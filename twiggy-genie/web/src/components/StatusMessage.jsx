/**
 * Reusable loading, empty, error, and info banners matching Twiggy Genie styling.
 */
export function LoadingPanel({ title = 'Loading…', detail = 'Fetching live data from Twiggy Genie.' }) {
  return (
    <div className="pan" role="status" aria-live="polite">
      <p className="eye">PLEASE WAIT</p>
      <h3>{title}</h3>
      <p className="sub">{detail}</p>
    </div>
  );
}

export function ErrorBanner({ message, onRetry = null }) {
  if (!message) return null;
  return (
    <div className="note" role="alert">
      <div className="row">
        <div>
          <p className="eye">NOTICE</p>
          <p>{message}</p>
        </div>
        {onRetry && (
          <button type="button" className="btn sm w" onClick={onRetry}>
            Retry
          </button>
        )}
      </div>
    </div>
  );
}

export function EmptyPanel({ title, message, action = null }) {
  return (
    <div className="pan">
      <h3>{title}</h3>
      <p className="sub">{message}</p>
      {action && <div style={{ marginTop: '14px' }}>{action}</div>}
    </div>
  );
}
