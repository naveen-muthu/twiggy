import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../hooks/AuthContext';

/**
 * Guards authenticated routes and redirects unauthenticated users to /login.
 */
function ProtectedRoute({ children }) {
  const { isAuthenticated, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="app" style={{ alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
        <div className="pan" role="status">
          <p className="eye">TWIGGY GENIE</p>
          <h3>Verifying your session…</h3>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  return children;
}

export default ProtectedRoute;
