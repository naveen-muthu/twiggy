import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapContainer, Marker, Polyline, Popup, TileLayer, useMap } from 'react-leaflet';

function makePinIcon(label, bgHex, borderHex = '#FFFFFF', pulse = false) {
  return L.divIcon({
    className: 'tg-map-pin-wrapper',
    html: `<div class="tg-map-pin${pulse ? ' is-live' : ''}" style="background:${bgHex};border-color:${borderHex};"><span>${label}</span></div>`,
    iconSize: [34, 34],
    iconAnchor: [17, 17],
    popupAnchor: [0, -18],
  });
}

const RESTAURANT_ICON = makePinIcon('R', '#8B110B');
const CUSTOMER_ICON = makePinIcon('C', '#E64815');
const PARTNER_ICON = makePinIcon('D', '#16803C', '#FFFFFF', true);

/**
 * Child controller hooked into Leaflet context for smooth bounds fitting,
 * zoom controls, and manual recenter.
 */
function MapViewportController({ points, recenterNonce }) {
  const map = useMap();

  useEffect(() => {
    if (!points || points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 14, { animate: true });
      return;
    }
    const bounds = L.latLngBounds(points);
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [44, 44], maxZoom: 16 });
    }
  }, [map, points, recenterNonce]);

  return null;
}

function ZoomRecenterToolbar({ onZoomIn, onZoomOut, onRecenter }) {
  return (
    <div className="map-controls" role="group" aria-label="Map zoom and recenter controls">
      <button type="button" className="btn sm" onClick={onZoomIn} title="Zoom in">
        + Zoom in
      </button>
      <button type="button" className="btn sm" onClick={onZoomOut} title="Zoom out">
        − Zoom out
      </button>
      <button type="button" className="btn p sm" onClick={onRecenter} title="Recenter map">
        ⌖ Recenter
      </button>
    </div>
  );
}

/**
 * Interactive OpenStreetMap + OSRM real-world food delivery map.
 * Displays verified restaurant coordinates, customer delivery coordinates,
 * authentic OSRM road route (without faking straight-line distance as road distance),
 * and live delivery-partner GPS coordinates only when actually received by the backend.
 */
function DeliveryTrackingMap({
  order,
  tracking,
  routeLoading,
  gpsBusy,
  gpsFeedback,
  onRefreshRoute,
  onShareBrowserGps,
}) {
  const mapRef = useRef(null);
  const [recenterNonce, setRecenterNonce] = useState(0);

  const restLoc = tracking?.restaurant_location || {
    lat: order?.restaurant?.lat ?? null,
    lng: order?.restaurant?.lng ?? null,
    name: order?.restaurant?.name,
    city: order?.restaurant?.city,
  };
  const delLoc = tracking?.delivery_location || {
    lat: order?.delivery?.lat ?? null,
    lng: order?.delivery?.lng ?? null,
    address: order?.delivery?.address,
    source: order?.delivery?.lat !== null && order?.delivery?.lng !== null ? 'order_coordinates' : 'unavailable',
  };
  const partnerLoc = tracking?.partner_location || null;
  const route = tracking?.route || null;
  const partnerRoute = tracking?.partner_route || null;

  const hasRestCoords = restLoc?.lat !== null && restLoc?.lng !== null;
  const hasDelCoords = delLoc?.lat !== null && delLoc?.lng !== null;
  const hasPartnerCoords = Boolean(tracking?.live_gps_available && partnerLoc?.lat != null && partnerLoc?.lng != null);

  const fitPoints = useMemo(() => {
    const pts = [];
    if (hasRestCoords) pts.push([restLoc.lat, restLoc.lng]);
    if (hasDelCoords) pts.push([delLoc.lat, delLoc.lng]);
    if (hasPartnerCoords) pts.push([partnerLoc.lat, partnerLoc.lng]);
    if (route?.available && Array.isArray(route.coordinates) && route.coordinates.length > 0) {
      pts.push(...route.coordinates);
    }
    return pts;
  }, [hasRestCoords, hasDelCoords, hasPartnerCoords, restLoc?.lat, restLoc?.lng, delLoc?.lat, delLoc?.lng, partnerLoc?.lat, partnerLoc?.lng, route]);

  const initialCenter = useMemo(() => {
    if (hasPartnerCoords) return [partnerLoc.lat, partnerLoc.lng];
    if (hasRestCoords) return [restLoc.lat, restLoc.lng];
    if (hasDelCoords) return [delLoc.lat, delLoc.lng];
    return [12.9716, 77.5946];
  }, [hasPartnerCoords, hasRestCoords, hasDelCoords, partnerLoc, restLoc, delLoc]);

  const isTerminal = order?.status === 'DELIVERED' || order?.status === 'CANCELLED';
  const lastUpdatedText = partnerLoc?.updated_at
    ? new Date(partnerLoc.updated_at).toLocaleString()
    : null;

  return (
    <div className="pan tracking-map-panel">
      <div className="row" style={{ marginBottom: '12px' }}>
        <div>
          <p className="eye">REAL-WORLD OPENSTREETMAP &amp; OSRM ROUTE</p>
          <h3 style={{ marginBottom: '2px' }}>Live Delivery Tracking Map</h3>
        </div>
        <div className="acts">
          <span className={`tag ${hasPartnerCoords ? 'open' : 'g'}`}>
            {hasPartnerCoords ? '● Live GPS active' : 'Live GPS unavailable'}
          </span>
        </div>
      </div>

      {/* Live GPS Honesty Notice */}
      {!hasPartnerCoords ? (
        <div className="note" role="status">
          <b>Live delivery-partner GPS not yet connected:</b>{' '}
          {tracking?.gps_status_message ||
            'No real delivery-partner GPS coordinates have been received for this order yet. Marker movement is never simulated.'}
        </div>
      ) : (
        <div className="note" style={{ background: '#E8F8EE', borderColor: 'rgba(22,128,60,0.25)', color: '#14532D' }}>
          <b>GPS source ({partnerLoc.source}):</b>{' '}
          {partnerLoc.lat.toFixed(5)}, {partnerLoc.lng.toFixed(5)}
          {partnerLoc.accuracy_meters != null ? ` (±${Math.round(partnerLoc.accuracy_meters)}m)` : ''}
          {lastUpdatedText ? ` · Last updated: ${lastUpdatedText}` : ''}
        </div>
      )}

      {/* Missing delivery coords or unavailable OSRM route warning */}
      {!routeLoading && !hasDelCoords && (
        <p className="err" style={{ marginBottom: '10px' }}>
          Customer delivery coordinates unavailable ({delLoc?.error || 'address could not be geocoded'}). Add your delivery GPS location or a full street address to render the road route.
        </p>
      )}
      {!routeLoading && hasDelCoords && route && !route.available && (
        <p className="err" style={{ marginBottom: '10px' }}>
          Road routing unavailable: {route.error || 'OSRM route could not be fetched.'}
        </p>
      )}

      {/* Road Route Metrics (strictly from OSRM, never faked) */}
      <div className="map-metrics">
        <div className="map-metric-box">
          <small>Road Distance (OSRM)</small>
          <b>{routeLoading ? 'Calculating…' : route?.available ? `${route.distance_km} km` : 'Unavailable'}</b>
        </div>
        <div className="map-metric-box">
          <small>Driving Travel Time</small>
          <b>
            {routeLoading
              ? 'Calculating…'
              : partnerRoute?.available
              ? `${partnerRoute.duration_minutes} min (from partner)`
              : route?.available
              ? `${route.duration_minutes} min`
              : 'Unavailable'}
          </b>
        </div>
        <div className="map-metric-box">
          <small>Total Order ETA</small>
          <b>
            {order?.status === 'DELIVERED'
              ? 'Delivered'
              : order?.status === 'CANCELLED'
              ? 'Cancelled'
              : `~${order?.eta?.estimated_eta_minutes} min`}
          </b>
        </div>
      </div>

      {/* Real Geographic Map */}
      {hasRestCoords || hasDelCoords || hasPartnerCoords ? (
        <div className="tracking-map-shell">
          <MapContainer
            ref={mapRef}
            center={initialCenter}
            zoom={13}
            scrollWheelZoom={false}
            zoomControl={false}
            className="tracking-leaflet-map"
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />
            <MapViewportController points={fitPoints} recenterNonce={recenterNonce} />

            {hasRestCoords && (
              <Marker position={[restLoc.lat, restLoc.lng]} icon={RESTAURANT_ICON}>
                <Popup>
                  <strong>{restLoc.name}</strong>
                  <br />
                  Restaurant ({restLoc.city})
                  <br />
                  Verified: {restLoc.lat.toFixed(4)}, {restLoc.lng.toFixed(4)}
                </Popup>
              </Marker>
            )}

            {hasDelCoords && (
              <Marker position={[delLoc.lat, delLoc.lng]} icon={CUSTOMER_ICON}>
                <Popup>
                  <strong>Customer Delivery Location</strong>
                  <br />
                  {delLoc.address}
                  <br />
                  Source: {delLoc.source === 'nominatim_geocoded' ? 'OpenStreetMap Geocoded' : 'Order GPS'}
                </Popup>
              </Marker>
            )}

            {hasPartnerCoords && (
              <Marker position={[partnerLoc.lat, partnerLoc.lng]} icon={PARTNER_ICON}>
                <Popup>
                  <strong>Delivery Partner ({partnerLoc.source})</strong>
                  <br />
                  {partnerLoc.lat.toFixed(5)}, {partnerLoc.lng.toFixed(5)}
                  <br />
                  Updated: {lastUpdatedText || 'Just now'}
                </Popup>
              </Marker>
            )}

            {route?.available && route.coordinates.length >= 2 && (
              <Polyline
                positions={route.coordinates}
                pathOptions={{ color: '#E64815', weight: 5, opacity: 0.85 }}
              />
            )}

            {partnerRoute?.available && partnerRoute.coordinates.length >= 2 && (
              <Polyline
                positions={partnerRoute.coordinates}
                pathOptions={{ color: '#16803C', weight: 4, opacity: 0.9, dashArray: '8 6' }}
              />
            )}
          </MapContainer>
        </div>
      ) : (
        <div className="empty">No verified geographic coordinates available for this order yet.</div>
      )}

      {/* Map Toolbar + Optional Browser Test GPS Control */}
      <div className="row" style={{ marginTop: '12px' }}>
        <ZoomRecenterToolbar
          onZoomIn={() => mapRef.current?.zoomIn()}
          onZoomOut={() => mapRef.current?.zoomOut()}
          onRecenter={() => setRecenterNonce((n) => n + 1)}
        />

        <div className="acts">
          <button
            type="button"
            className="btn sm"
            disabled={routeLoading}
            onClick={onRefreshRoute}
          >
            {routeLoading ? 'Refreshing…' : '↻ Refresh route & GPS'}
          </button>
          {!isTerminal && (
            <button
              type="button"
              className="btn sm"
              disabled={gpsBusy}
              onClick={onShareBrowserGps}
              title="Uses browser Geolocation API as an authentic test GPS coordinate update"
            >
              {gpsBusy ? 'Reading GPS…' : '📍 Send Browser GPS (Test Source)'}
            </button>
          )}
        </div>
      </div>

      {gpsFeedback && (
        <p className="fine" role="status" style={{ marginTop: '8px' }}>
          {gpsFeedback}
        </p>
      )}
    </div>
  );
}

export default DeliveryTrackingMap;
