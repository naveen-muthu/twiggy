import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import DeliveryTrackingMap from '../components/DeliveryTrackingMap';
import { EmptyPanel, ErrorBanner, LoadingPanel } from '../components/StatusMessage';
import AppLayout from '../layouts/AppLayout';
import { formatInr } from '../services/apiClient';
import {
  cancelOrder,
  getOrderDetails,
  getOrderLocation,
  getOrderRoute,
  listOrders,
  simulateNextOrderStep,
  updateOrderLocation,
} from '../services/orderService';

const LIFECYCLE_STEPS = [
  ['PLACED', 'Order placed'],
  ['ACCEPTED', 'Restaurant accepted'],
  ['PREPARING', 'Preparing your food'],
  ['OUT_FOR_DELIVERY', 'Out for delivery'],
  ['DELIVERED', 'Delivered'],
];

const ACTIVE_STATUSES = new Set(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY']);

/**
 * Screen 8: Order Tracking with real-world OpenStreetMap + OSRM route map,
 * live delivery-partner GPS polling, 5-step order progress, cancel, and status simulator.
 */
function TrackingPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedOrder = searchParams.get('order');

  const [ordersList, setOrdersList] = useState([]);
  const [activeOrder, setActiveOrder] = useState(null);
  const [tracking, setTracking] = useState(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [gpsFeedback, setGpsFeedback] = useState('');

  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState('');
  const [error, setError] = useState('');

  const loadRouteAndTracking = useCallback(async (orderCode) => {
    if (!orderCode) return;
    setRouteLoading(true);
    try {
      const bundle = await getOrderRoute(orderCode);
      setTracking(bundle);
    } catch {
      // Fallback gracefully to location-only check if route call fails
      try {
        const loc = await getOrderLocation(orderCode);
        setTracking((prev) => ({ ...(prev || {}), ...loc }));
      } catch {
        // Keep existing state safely
      }
    } finally {
      setRouteLoading(false);
    }
  }, []);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError('');
    setGpsFeedback('');
    try {
      const listRes = await listOrders();
      const rows = listRes.orders || [];
      setOrdersList(rows);

      if (rows.length === 0) {
        setActiveOrder(null);
        setTracking(null);
        return;
      }

      const targetCode =
        requestedOrder && rows.some((r) => r.order_code === requestedOrder || String(r.id) === requestedOrder)
          ? requestedOrder
          : rows[0].order_code;

      const detailRes = await getOrderDetails(targetCode);
      setActiveOrder(detailRes.order);
      await loadRouteAndTracking(detailRes.order.order_code);
    } catch (err) {
      setError(err.message || 'Unable to load orders.');
    } finally {
      setLoading(false);
    }
  }, [requestedOrder, loadRouteAndTracking]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  // Poll live delivery partner GPS every 5 seconds only while order is active
  useEffect(() => {
    if (!activeOrder?.order_code || !ACTIVE_STATUSES.has(activeOrder.status)) {
      return undefined;
    }

    let cancelled = false;
    const pollId = setInterval(async () => {
      try {
        const latest = await getOrderLocation(activeOrder.order_code);
        if (!cancelled) {
          setTracking((prev) =>
            prev
              ? {
                  ...prev,
                  status: latest.status,
                  eta: latest.eta,
                  partner_location: latest.partner_location,
                  live_gps_available: latest.live_gps_available,
                  gps_status_message: latest.gps_status_message,
                }
              : latest
          );
          if (latest.status !== activeOrder.status) {
            setActiveOrder((prev) => (prev ? { ...prev, status: latest.status } : prev));
          }
        }
      } catch {
        // Ignore transient background poll errors cleanly
      }
    }, 5000);

    return () => {
      cancelled = true;
      clearInterval(pollId);
    };
  }, [activeOrder?.order_code, activeOrder?.status]);

  const handleSelectOrder = (orderCode) => {
    setSearchParams({ order: orderCode });
  };

  const handleShareBrowserGps = () => {
    if (!activeOrder) return;
    setGpsFeedback('');
    if (!navigator.geolocation) {
      setGpsFeedback('Geolocation is not supported by this browser.');
      return;
    }

    setGpsBusy(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const updated = await updateOrderLocation(activeOrder.order_code, {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy_meters: pos.coords.accuracy,
            heading_deg: Number.isFinite(pos.coords.heading) ? pos.coords.heading : undefined,
            speed_mps: Number.isFinite(pos.coords.speed) ? pos.coords.speed : undefined,
            source: 'browser_gps_test',
          });
          setTracking((prev) => ({ ...(prev || {}), ...updated }));
          setGpsFeedback('Sent current browser GPS coordinates to tracking API and refreshed map.');
          await loadRouteAndTracking(activeOrder.order_code);
        } catch (err) {
          setGpsFeedback(err.message || 'Unable to store GPS coordinates.');
        } finally {
          setGpsBusy(false);
        }
      },
      (geoErr) => {
        const msgMap = {
          1: 'Location permission denied. Enable browser location permission or wait for delivery-partner GPS.',
          2: 'GPS position unavailable from device.',
          3: 'GPS location request timed out.',
        };
        setGpsFeedback(msgMap[geoErr.code] || geoErr.message || 'Unable to read GPS location.');
        setGpsBusy(false);
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  const handleSimulateNext = async () => {
    if (!activeOrder || busyAction) return;
    setError('');
    setBusyAction('simulate');
    try {
      const res = await simulateNextOrderStep(activeOrder.order_code);
      setActiveOrder(res.order);
      setOrdersList((prev) =>
        prev.map((o) => (o.id === res.order.id ? { ...o, status: res.order.status } : o))
      );
    } catch (err) {
      setError(err.message || 'Unable to advance order status.');
    } finally {
      setBusyAction('');
    }
  };

  const handleCancelOrder = async () => {
    if (!activeOrder || busyAction) return;
    setError('');
    setBusyAction('cancel');
    try {
      const res = await cancelOrder(activeOrder.order_code, 'Cancelled by customer');
      setActiveOrder(res.order);
      setOrdersList((prev) =>
        prev.map((o) => (o.id === res.order.id ? { ...o, status: res.order.status } : o))
      );
    } catch (err) {
      setError(err.message || 'Order can no longer be cancelled.');
    } finally {
      setBusyAction('');
    }
  };

  const currentIdx = LIFECYCLE_STEPS.findIndex(([code]) => code === activeOrder?.status);
  const canCancel = activeOrder?.status === 'PLACED' || activeOrder?.status === 'ACCEPTED';
  const canAdvance = Boolean(
    activeOrder && activeOrder.status !== 'DELIVERED' && activeOrder.status !== 'CANCELLED'
  );

  return (
    <AppLayout activeNav="tracking" title="Order Tracking" pageIndex="08">
      <div className="intro">
        <p className="eye">{activeOrder ? `ORDER ${activeOrder.order_code}` : 'MY ORDERS'}</p>
        <h1>Track your order</h1>
        <p>
          {activeOrder
            ? `${activeOrder.restaurant?.name} · Status: ${activeOrder.status}`
            : 'View live status and history for your placed orders.'}
        </p>
      </div>

      <ErrorBanner message={error} onRetry={loadOrders} />

      {loading ? (
        <LoadingPanel title="Loading your orders…" />
      ) : !activeOrder ? (
        <EmptyPanel
          title="No orders yet"
          message="Place an order from your cart or AI Genie to track it here."
          action={
            <Link className="btn p" to="/restaurants">
              Browse restaurants
            </Link>
          }
        />
      ) : (
        <>
          {ordersList.length > 1 && (
            <div className="pan">
              <p className="eye">RECENT ORDERS</p>
              <div className="chips" style={{ marginTop: '8px' }}>
                {ordersList.map((o) => (
                  <button
                    key={o.order_code}
                    type="button"
                    className="chip"
                    aria-pressed={o.order_code === activeOrder.order_code}
                    onClick={() => handleSelectOrder(o.order_code)}
                  >
                    {o.order_code} · {o.status}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="two">
            <div>
              <DeliveryTrackingMap
                order={activeOrder}
                tracking={tracking}
                routeLoading={routeLoading}
                gpsBusy={gpsBusy}
                gpsFeedback={gpsFeedback}
                onRefreshRoute={() => loadRouteAndTracking(activeOrder.order_code)}
                onShareBrowserGps={handleShareBrowserGps}
              />

              <div className="map" role="region" aria-label="Delivery summary">
                <div>
                  <p className="eye">DELIVERING TO</p>
                  <p style={{ marginTop: '6px' }}>
                    <b>{activeOrder.delivery?.address}</b>
                  </p>
                  <p className="fine">
                    {activeOrder.restaurant?.name} ({activeOrder.restaurant?.city}) →{' '}
                    {activeOrder.eta?.estimated_prep_minutes}m prep +{' '}
                    {activeOrder.eta?.estimated_travel_minutes}m travel
                  </p>
                </div>
              </div>

              <div className="pan">
                <p className="eye">ITEMS</p>
                <div className="sum">
                  {activeOrder.items.map((item) => (
                    <div key={item.id}>
                      <span>
                        {item.quantity} × {item.name}
                      </span>
                      <span>{formatInr(item.line_total)}</span>
                    </div>
                  ))}
                  <div>
                    <span>Delivery + Service + GST</span>
                    <span>
                      {formatInr(
                        Number(activeOrder.charges?.delivery_fee || 0) +
                          Number(activeOrder.charges?.service_fee || 0) +
                          Number(activeOrder.charges?.tax_amount || 0)
                      )}
                    </span>
                  </div>
                  <div className="tot">
                    <span>Total</span>
                    <span>{formatInr(activeOrder.charges?.total_amount)}</span>
                  </div>
                </div>
              </div>
            </div>

            <aside>
              <div className="pan">
                <p className="eye">ESTIMATED ARRIVAL</p>
                <h3>
                  {activeOrder.status === 'CANCELLED'
                    ? 'Order cancelled'
                    : activeOrder.status === 'DELIVERED'
                    ? 'Delivered'
                    : `~${activeOrder.eta?.estimated_eta_minutes} min`}
                </h3>
                {activeOrder.cancel_reason && (
                  <p className="sub">Reason: {activeOrder.cancel_reason}</p>
                )}
              </div>

              <div className="pan">
                <h4>Order progress</h4>
                <ol className="steps">
                  {LIFECYCLE_STEPS.map(([code, label], idx) => {
                    const done = currentIdx >= idx;
                    const current = currentIdx === idx;
                    return (
                      <li key={code} className={`${done ? 'd' : ''} ${current ? 'c' : ''}`.trim()}>
                        <i>{done ? '✓' : idx + 1}</i>
                        <span>
                          {label}
                          {current && code !== 'DELIVERED' ? ' · current' : ''}
                        </span>
                      </li>
                    );
                  })}
                </ol>

                {canAdvance && (
                  <button
                    type="button"
                    className="btn p full"
                    disabled={Boolean(busyAction)}
                    onClick={handleSimulateNext}
                  >
                    {busyAction === 'simulate' ? 'Updating…' : 'Simulate next status step'}
                  </button>
                )}

                {canCancel && (
                  <button
                    type="button"
                    className="btn full"
                    disabled={Boolean(busyAction)}
                    onClick={handleCancelOrder}
                  >
                    {busyAction === 'cancel' ? 'Cancelling…' : 'Cancel order'}
                  </button>
                )}
              </div>

              <Link className="btn full" to="/dashboard">
                ← Back to dashboard
              </Link>
            </aside>
          </div>
        </>
      )}
    </AppLayout>
  );
}

export default TrackingPage;
