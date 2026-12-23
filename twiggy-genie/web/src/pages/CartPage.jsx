import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorBanner, LoadingPanel } from '../components/StatusMessage';
import { useCart } from '../hooks/CartContext';
import AppLayout from '../layouts/AppLayout';
import { formatInr } from '../services/apiClient';
import { getDishImage } from '../services/dishImages';

/**
 * Screen 6: Shopping Cart connected to GET/PATCH/DELETE /api/cart*.
 * Shows verified high-resolution dish photography when matched, or clean monogram tile when unmatched.
 */
function CartPage() {
  const {
    restaurant,
    items,
    summary,
    itemCount,
    loading,
    mutating,
    error,
    setQuantity,
    removeItem,
    clearCart,
    refreshCart,
  } = useCart();

  const [actionError, setActionError] = useState('');

  const handleQtyChange = async (dishId, nextQty) => {
    setActionError('');
    try {
      await setQuantity(dishId, nextQty);
    } catch (err) {
      setActionError(err.message || 'Unable to update quantity.');
    }
  };

  const handleRemove = async (dishId) => {
    setActionError('');
    try {
      await removeItem(dishId);
    } catch (err) {
      setActionError(err.message || 'Unable to remove item.');
    }
  };

  const handleClear = async () => {
    setActionError('');
    try {
      await clearCart();
    } catch (err) {
      setActionError(err.message || 'Unable to clear cart.');
    }
  };

  const backMenuPath = restaurant ? `/restaurants/${restaurant.id}` : '/restaurants';

  return (
    <AppLayout activeNav="cart" title="Cart" pageIndex="06">
      <Link className="back" to={backMenuPath}>
        ← {restaurant ? `Back to ${restaurant.name}` : 'Browse restaurants'}
      </Link>

      <div className="intro">
        <p className="eye">ORDERING / STEP 01 OF 02</p>
        <h1>Your cart</h1>
        <p>
          {itemCount > 0
            ? `${itemCount} item${itemCount > 1 ? 's' : ''} from ${restaurant?.name || 'restaurant'}.`
            : 'Your cart is empty.'}
        </p>
      </div>

      <ErrorBanner message={actionError || error} onRetry={refreshCart} />

      {restaurant && restaurant.is_open === false && (
        <div className="note" role="alert">
          {restaurant.name} is currently closed and cannot accept checkout.
        </div>
      )}

      {loading ? (
        <LoadingPanel title="Loading your cart…" />
      ) : (
        <div className="two">
          <div className="pan">
            {items.length === 0 ? (
              <p className="empty">
                Nothing here yet.{' '}
                <Link className="link" to="/restaurants">
                  Browse restaurants
                </Link>
              </p>
            ) : (
              <>
                {items.map((item) => {
                  const dishPhoto = getDishImage(item.dish_id);
                  const initials = (item.name || 'D')
                    .split(' ')
                    .slice(0, 2)
                    .map((w) => w[0])
                    .join('')
                    .toUpperCase();

                  return (
                    <div key={item.dish_id} className="item">
                      <span className="thumb">
                        {dishPhoto ? (
                          <img src={dishPhoto} alt={item.name} />
                        ) : (
                          <span className="thumb-initials" aria-hidden="true">
                            {initials}
                          </span>
                        )}
                      </span>
                      <div>
                        <b>{item.name}</b>
                        <small>
                          {formatInr(item.unit_price)} each · {item.veg_type} · {item.dish_id}
                        </small>
                        <button
                          type="button"
                          className="rm"
                          disabled={mutating}
                          onClick={() => handleRemove(item.dish_id)}
                        >
                          Remove
                        </button>
                      </div>
                      <span className="qty">
                        <button
                          type="button"
                          disabled={mutating}
                          aria-label={`Decrease ${item.name}`}
                          onClick={() => handleQtyChange(item.dish_id, item.quantity - 1)}
                        >
                          −
                        </button>
                        <span aria-live="polite">{item.quantity}</span>
                        <button
                          type="button"
                          disabled={mutating}
                          aria-label={`Increase ${item.name}`}
                          onClick={() => handleQtyChange(item.dish_id, item.quantity + 1)}
                        >
                          +
                        </button>
                      </span>
                      <span className="price">{formatInr(item.line_total)}</span>
                    </div>
                  );
                })}

                <div style={{ marginTop: '14px' }}>
                  <button type="button" className="btn sm" disabled={mutating} onClick={handleClear}>
                    Clear cart
                  </button>
                </div>
              </>
            )}
          </div>

          <aside className="pan">
            <p className="eye">ORDER SUMMARY</p>
            <h3>Your total</h3>
            <div className="sum">
              <div>
                <span>Subtotal</span>
                <span>{formatInr(summary.subtotal)}</span>
              </div>
              <div>
                <span>Delivery fee</span>
                <span>{formatInr(summary.delivery_fee)}</span>
              </div>
              <div>
                <span>Service fee</span>
                <span>{formatInr(summary.service_fee)}</span>
              </div>
              <div>
                <span>Estimated GST (5%)</span>
                <span>{formatInr(summary.tax_amount)}</span>
              </div>
              {summary.estimated_eta_minutes > 0 && (
                <div>
                  <span>Estimated ETA</span>
                  <span>~{summary.estimated_eta_minutes} min</span>
                </div>
              )}
              <div className="tot">
                <span>Total</span>
                <span>{formatInr(summary.total_amount)}</span>
              </div>
            </div>

            <Link
              className="btn p full"
              to="/checkout"
              aria-disabled={items.length === 0 || restaurant?.is_open === false}
            >
              Continue to checkout →
            </Link>
            <Link className="btn full" to={backMenuPath}>
              ← Add more items
            </Link>
            <p className="fine">Prices are verified live from the database at checkout.</p>
          </aside>
        </div>
      )}
    </AppLayout>
  );
}

export default CartPage;
