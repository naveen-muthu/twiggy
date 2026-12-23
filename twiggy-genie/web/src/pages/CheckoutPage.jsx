import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { EmptyPanel, ErrorBanner } from '../components/StatusMessage';
import { useAuth } from '../hooks/AuthContext';
import { useCart } from '../hooks/CartContext';
import { useProfile } from '../hooks/ProfileContext';
import AppLayout from '../layouts/AppLayout';
import { formatInr } from '../services/apiClient';
import {
  confirmHighValueOrder,
  confirmOrder,
  placeOrder,
  previewOrder,
} from '../services/orderService';

const TIP_OPTIONS = [
  ['No tip', 0],
  ['₹20', 20],
  ['₹50', 50],
  ['₹100', 100],
];

/**
 * Screen 7: Order Preview & Checkout with explicit confirmation ID gate
 * and mandatory second distinct approval for totals above ₹2,000.
 */
function CheckoutPage() {
  const { user } = useAuth();
  const { profile } = useProfile();
  const { restaurant, items, summary, itemCount, refreshCart } = useCart();
  const navigate = useNavigate();

  const [deliveryName, setDeliveryName] = useState('');
  const [deliveryPhone, setDeliveryPhone] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [deliveryLat, setDeliveryLat] = useState(null);
  const [deliveryLng, setDeliveryLng] = useState(null);
  const [gpsMsg, setGpsMsg] = useState('');
  const [deliveryNote, setDeliveryNote] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('pay_on_delivery');
  const [tipAmount, setTipAmount] = useState(0);

  const [preview, setPreview] = useState(null);
  const [busyAction, setBusyAction] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (user?.name && !deliveryName) setDeliveryName(user.name);
    if (user?.phone && !deliveryPhone) setDeliveryPhone(user.phone);
    if (profile?.default_address && !deliveryAddress) setDeliveryAddress(profile.default_address);
  }, [user, profile, deliveryName, deliveryPhone, deliveryAddress]);

  const invalidatePreview = () => {
    if (preview) setPreview(null);
  };

  const handleRequestPreview = async () => {
    setError('');
    if (!deliveryName.trim() || deliveryName.trim().length < 2) {
      setError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!deliveryAddress.trim() || deliveryAddress.trim().length < 5) {
      setError('Please enter a delivery address (at least 5 characters).');
      return;
    }

    setBusyAction('preview');
    try {
      const data = await previewOrder({
        tipAmount,
        deliveryAddress: deliveryAddress.trim(),
        ...(deliveryLat !== null && deliveryLng !== null ? { deliveryLat, deliveryLng } : {}),
      });
      setPreview(data);
    } catch (err) {
      setError(err.message || 'Unable to generate order preview.');
    } finally {
      setBusyAction('');
    }
  };

  const handleConfirmStep1 = async () => {
    if (!preview?.confirmation_id || busyAction) return;
    setError('');
    setBusyAction('confirm1');
    try {
      const updated = await confirmOrder(preview.confirmation_id);
      setPreview((prev) => ({ ...prev, ...updated }));
    } catch (err) {
      setError(err.message || 'Order confirmation failed.');
    } finally {
      setBusyAction('');
    }
  };

  const handleConfirmHighValue = async () => {
    if (!preview?.confirmation_id || busyAction) return;
    setError('');
    setBusyAction('confirm2');
    try {
      const updated = await confirmHighValueOrder(preview.confirmation_id);
      setPreview((prev) => ({ ...prev, ...updated }));
    } catch (err) {
      setError(err.message || 'High-value confirmation failed.');
    } finally {
      setBusyAction('');
    }
  };

  const canPlaceOrder = Boolean(
    preview &&
      preview.status === 'confirmed' &&
      (!preview.requires_high_value_confirm || preview.high_value_confirmed)
  );

  const handlePlaceOrder = async (e) => {
    e.preventDefault();
    if (!canPlaceOrder || busyAction) return;
    setError('');
    setBusyAction('place');
    try {
      const res = await placeOrder({
        confirmationId: preview.confirmation_id,
        deliveryName: deliveryName.trim(),
        deliveryPhone: deliveryPhone.trim() || null,
        deliveryAddress: deliveryAddress.trim(),
        deliveryNote: deliveryNote.trim() || null,
        paymentMethod,
      });
      await refreshCart();
      navigate(`/tracking?order=${encodeURIComponent(res.order.order_code)}`, { replace: true });
    } catch (err) {
      setError(err.message || 'Failed to place order.');
      if (err.code === 'CONFIRMATION_EXPIRED' || err.code === 'CART_HASH_MISMATCH') {
        setPreview(null);
      }
    } finally {
      setBusyAction('');
    }
  };

  if (itemCount === 0) {
    return (
      <AppLayout activeNav="cart" title="Checkout" pageIndex="07">
        <Link className="back" to="/cart">
          ← Back to cart
        </Link>
        <EmptyPanel
          title="Your cart is empty"
          message="Add dishes from a restaurant before checking out."
          action={
            <Link className="btn p" to="/restaurants">
              Browse restaurants
            </Link>
          }
        />
      </AppLayout>
    );
  }

  return (
    <AppLayout activeNav="cart" title="Checkout" pageIndex="07">
      <Link className="back" to="/cart">
        ← Back to cart
      </Link>

      <div className="intro">
        <p className="eye">ORDERING / STEP 02 OF 02</p>
        <h1>Order preview &amp; checkout</h1>
        <p>Review live totals and explicitly confirm before placing your order.</p>
      </div>

      <ErrorBanner message={error} />

      <form className="two" noValidate onSubmit={handlePlaceOrder}>
        <div>
          <div className="pan stack">
            <p className="eye">01 / DELIVERY ({restaurant?.name})</p>
            <div className="grid2">
              <label className="fld">
                Full name
                <input
                  name="name"
                  required
                  value={deliveryName}
                  onChange={(e) => setDeliveryName(e.target.value)}
                />
              </label>
              <label className="fld">
                Phone (optional)
                <input
                  name="phone"
                  type="tel"
                  value={deliveryPhone}
                  onChange={(e) => setDeliveryPhone(e.target.value)}
                />
              </label>
            </div>
            <label className="fld">
              Delivery address
              <input
                name="address"
                placeholder="Street, area, city"
                required
                value={deliveryAddress}
                onChange={(e) => {
                  setDeliveryAddress(e.target.value);
                  invalidatePreview();
                }}
              />
            </label>
            <div className="row">
              <button
                type="button"
                className="btn sm"
                onClick={() => {
                  setGpsMsg('');
                  if (!navigator.geolocation) {
                    setGpsMsg('Browser geolocation is unavailable.');
                    return;
                  }
                  navigator.geolocation.getCurrentPosition(
                    (pos) => {
                      setDeliveryLat(Number(pos.coords.latitude.toFixed(6)));
                      setDeliveryLng(Number(pos.coords.longitude.toFixed(6)));
                      setGpsMsg(
                        `Captured exact GPS (${pos.coords.latitude.toFixed(4)}, ${pos.coords.longitude.toFixed(4)}) for route tracking.`
                      );
                      invalidatePreview();
                    },
                    (geoErr) => {
                      setGpsMsg(geoErr.message || 'Location permission denied.');
                    },
                    { enableHighAccuracy: true, timeout: 8000 }
                  );
                }}
              >
                📍 Use my current GPS coordinates
              </button>
              {deliveryLat !== null && deliveryLng !== null && (
                <span className="tag open">
                  GPS locked: {deliveryLat.toFixed(3)}, {deliveryLng.toFixed(3)}
                </span>
              )}
            </div>
            {gpsMsg && <p className="fine" style={{ marginTop: 0 }}>{gpsMsg}</p>}
            <label className="fld">
              Delivery note (optional)
              <input
                name="note"
                value={deliveryNote}
                onChange={(e) => setDeliveryNote(e.target.value)}
              />
            </label>
          </div>

          <div className="pan stack">
            <p className="eye">02 / PAYMENT (SIMULATED)</p>
            <label className="fld">
              Payment method
              <select
                name="pay"
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
              >
                <option value="pay_on_delivery">Pay on delivery</option>
                <option value="upi_demo">UPI (demo)</option>
                <option value="card_demo">Card (demo, not charged)</option>
              </select>
            </label>
          </div>

          <div className="pan">
            <p className="eye">03 / COURIER TIP</p>
            <div className="chips" role="group" aria-label="Tip">
              {TIP_OPTIONS.map(([label, value]) => (
                <button
                  key={label}
                  type="button"
                  className="chip"
                  aria-pressed={tipAmount === value}
                  onClick={() => {
                    setTipAmount(value);
                    invalidatePreview();
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        <aside className="pan">
          <p className="eye">ORDER PREVIEW &amp; SAFETY GATE</p>
          <h3>Review your order</h3>

          <div className="sum">
            {(preview?.items || items).map((item) => (
              <div key={item.dish_id}>
                <span>
                  {item.quantity} × {item.name}
                </span>
                <span>{formatInr(item.line_total)}</span>
              </div>
            ))}
            <div>
              <span>Subtotal</span>
              <span>{formatInr(preview ? preview.subtotal : summary.subtotal)}</span>
            </div>
            <div>
              <span>Delivery fee</span>
              <span>{formatInr(preview ? preview.delivery_fee : summary.delivery_fee)}</span>
            </div>
            <div>
              <span>Service fee</span>
              <span>{formatInr(preview ? preview.service_fee : summary.service_fee)}</span>
            </div>
            <div>
              <span>Estimated GST (5%)</span>
              <span>{formatInr(preview ? preview.tax_amount : summary.tax_amount)}</span>
            </div>
            {tipAmount > 0 && (
              <div>
                <span>Courier tip</span>
                <span>{formatInr(tipAmount)}</span>
              </div>
            )}
            <div className="tot">
              <span>Total</span>
              <span>
                {formatInr(preview ? preview.total_amount : Number(summary.total_amount) + tipAmount)}
              </span>
            </div>
          </div>

          {!preview ? (
            <button
              type="button"
              className="btn p full"
              disabled={Boolean(busyAction)}
              onClick={handleRequestPreview}
            >
              {busyAction === 'preview' ? 'Generating preview…' : '1. Generate Order Preview'}
            </button>
          ) : (
            <div className="stack" style={{ gap: '10px' }}>
              <div className="note" style={{ marginBottom: 0 }}>
                <p className="eye">CONFIRMATION ID</p>
                <p style={{ wordBreak: 'break-all', fontSize: '12px' }}>{preview.confirmation_id}</p>
                <p className="fine" style={{ marginTop: '6px' }}>
                  ETA: ~{preview.delivery?.estimated_eta_minutes} min · Status: {preview.status}
                </p>
              </div>

              {preview.status === 'pending' && (
                <button
                  type="button"
                  className="btn w full"
                  disabled={Boolean(busyAction)}
                  onClick={handleConfirmStep1}
                >
                  {busyAction === 'confirm1' ? 'Confirming…' : '2. Confirm Order Details'}
                </button>
              )}

              {preview.status === 'confirmed' &&
                preview.requires_high_value_confirm &&
                !preview.high_value_confirmed && (
                  <div className="note" style={{ marginBottom: 0 }}>
                    <p className="eye">HIGH-VALUE ORDER GUARD (&gt; ₹2,000)</p>
                    <p style={{ fontSize: '13px', marginBottom: '8px' }}>
                      This order totals {formatInr(preview.total_amount)}. A second explicit
                      confirmation is required before placing it.
                    </p>
                    <button
                      type="button"
                      className="btn w full"
                      disabled={Boolean(busyAction)}
                      onClick={handleConfirmHighValue}
                    >
                      {busyAction === 'confirm2'
                        ? 'Confirming…'
                        : '2b. Confirm Order Above ₹2,000'}
                    </button>
                  </div>
                )}

              <button
                type="submit"
                id="placeBtn"
                className="btn p full"
                disabled={!canPlaceOrder || Boolean(busyAction)}
              >
                {busyAction === 'place'
                  ? 'Placing order…'
                  : `Place order · ${formatInr(preview.total_amount)} →`}
              </button>
            </div>
          )}

          <p className="fine">Orders require server-verified preview and explicit confirmation.</p>
        </aside>
      </form>
    </AppLayout>
  );
}

export default CheckoutPage;
