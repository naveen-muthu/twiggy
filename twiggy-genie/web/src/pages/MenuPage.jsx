import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import DishCard from '../components/DishCard';
import { EmptyPanel, ErrorBanner, LoadingPanel } from '../components/StatusMessage';
import { useCart } from '../hooks/CartContext';
import { useProfile } from '../hooks/ProfileContext';
import AppLayout from '../layouts/AppLayout';
import { getRestaurantMenu } from '../services/restaurantService';

const CATEGORIES = ['All', 'Regular', 'Special', 'Combo', 'Large'];
const VEG_TYPES = ['All', 'veg', 'egg', 'nonveg'];

/**
 * Screen 5: Restaurant Menu connected to GET /api/restaurants/:id/menu and POST /api/cart/items.
 */
function MenuPage() {
  const { id } = useParams();
  const { profile } = useProfile();
  const { itemCount, addItem, clearCart } = useCart();

  const [category, setCategory] = useState('All');
  const [vegType, setVegType] = useState('All');
  const [jainOnly, setJainOnly] = useState(false);
  const [safeOnly, setSafeOnly] = useState(false);
  const [maxSpice, setMaxSpice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');
  const [query, setQuery] = useState('');

  const [restaurant, setRestaurant] = useState(null);
  const [dishes, setDishes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [actionMsg, setActionMsg] = useState('');
  const [conflictDish, setConflictDish] = useState(null);
  const [addingDishId, setAddingDishId] = useState(null);

  const loadMenu = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await getRestaurantMenu(id, {
        ...(category !== 'All' ? { category } : {}),
        ...(vegType !== 'All' ? { veg_type: vegType } : {}),
        ...(jainOnly ? { jain_friendly: true } : {}),
        ...(safeOnly ? { safe_only: true } : {}),
        ...(maxSpice !== '' ? { max_spice_level: maxSpice } : {}),
        ...(maxPrice !== '' ? { max_price: maxPrice } : {}),
        ...(query.trim() ? { q: query.trim() } : {}),
      });
      setRestaurant(data.restaurant);
      setDishes(data.dishes || []);
    } catch (err) {
      setError(err.message || 'Failed to load restaurant menu.');
    } finally {
      setLoading(false);
    }
  }, [id, category, vegType, jainOnly, safeOnly, maxSpice, maxPrice, query]);

  useEffect(() => {
    const timer = setTimeout(() => {
      loadMenu();
    }, 120);
    return () => clearTimeout(timer);
  }, [loadMenu]);

  const handleAddDish = async (dish) => {
    setActionMsg('');
    setConflictDish(null);
    setAddingDishId(dish.id);
    try {
      await addItem({ dishId: dish.id, quantity: 1 });
      setActionMsg(`Added ${dish.name} to your cart.`);
    } catch (err) {
      if (err.code === 'CART_RESTAURANT_CONFLICT') {
        setConflictDish(dish);
      }
      setActionMsg(err.message || 'Could not add dish to cart.');
    } finally {
      setAddingDishId(null);
    }
  };

  const handleClearAndAdd = async () => {
    if (!conflictDish) return;
    const dishToAdd = conflictDish;
    setConflictDish(null);
    setAddingDishId(dishToAdd.id);
    try {
      await clearCart();
      await addItem({ dishId: dishToAdd.id, quantity: 1 });
      setActionMsg(`Cleared previous cart and added ${dishToAdd.name}.`);
    } catch (err) {
      setActionMsg(err.message || 'Unable to switch restaurant cart.');
    } finally {
      setAddingDishId(null);
    }
  };

  const hasProfileGuards = Boolean(profile?.diet || profile?.allergens?.length || profile?.budget);

  return (
    <AppLayout activeNav="restaurants" title={restaurant?.name || 'Menu'} pageIndex="05">
      <Link className="back" to="/restaurants">
        ← Back to restaurants
      </Link>

      {loading && !restaurant ? (
        <LoadingPanel title="Loading menu…" />
      ) : error && !restaurant ? (
        <ErrorBanner message={error} onRetry={loadMenu} />
      ) : (
        <>
          <div className="intro">
            <p className="eye">
              DISCOVER / {restaurant?.cuisine?.toUpperCase()} · {restaurant?.city?.toUpperCase()}
            </p>
            <h1>{restaurant?.name}</h1>
            <p>
              ★ {Number(restaurant?.rating || 0).toFixed(1)} · Hours {restaurant?.open_hours} · ~
              {restaurant?.estimated_min_eta_minutes} min ETA · {restaurant?.description}
            </p>
          </div>

          {!restaurant?.is_open_now && (
            <div className="note" role="alert">
              <p className="eye">CURRENTLY CLOSED</p>
              <p>{restaurant?.availability_reason || 'This restaurant is not accepting orders right now.'}</p>
            </div>
          )}

          {hasProfileGuards && (
            <div className="note">
              Your profile guards are active:{' '}
              {profile?.diet ? `diet ${profile.diet}` : 'no diet set'}
              {profile?.allergens?.length ? ` · avoiding ${profile.allergens.join(', ')}` : ''}
              {profile?.budget ? ` · target budget ₹${profile.budget}` : ''}
            </div>
          )}

          {actionMsg && (
            <div className="note" role="status">
              <div className="row">
                <span>{actionMsg}</span>
                {conflictDish && (
                  <button type="button" className="btn sm w" onClick={handleClearAndAdd}>
                    Clear cart &amp; add {conflictDish.name}
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="pan stack" style={{ gap: '12px' }}>
            <div className="row">
              <div className="chips" role="group" aria-label="Menu variant category">
                {CATEGORIES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    className="chip"
                    aria-pressed={category === c}
                    onClick={() => setCategory(c)}
                  >
                    {c}
                  </button>
                ))}
              </div>
              <Link className="btn p" to="/cart">
                View cart · <span>{itemCount}</span>
              </Link>
            </div>

            <div className="row">
              <div className="chips">
                {VEG_TYPES.map((vt) => (
                  <button
                    key={vt}
                    type="button"
                    className="chip"
                    aria-pressed={vegType === vt}
                    onClick={() => setVegType(vt)}
                  >
                    {vt === 'All' ? 'All types' : vt}
                  </button>
                ))}
                <button
                  type="button"
                  className="chip"
                  aria-pressed={jainOnly}
                  onClick={() => setJainOnly((v) => !v)}
                >
                  Jain only
                </button>
                <button
                  type="button"
                  className="chip"
                  aria-pressed={safeOnly}
                  onClick={() => setSafeOnly((v) => !v)}
                >
                  Safe for my profile
                </button>
              </div>

              <div className="chips">
                <label className="fld" style={{ width: '130px' }}>
                  <select
                    aria-label="Maximum spice level"
                    value={maxSpice}
                    onChange={(e) => setMaxSpice(e.target.value)}
                  >
                    <option value="">Any spice</option>
                    <option value="0">Non-spicy (0)</option>
                    <option value="1">Mild (≤ 1)</option>
                    <option value="2">Medium (≤ 2)</option>
                    <option value="3">Warm (≤ 3)</option>
                  </select>
                </label>
                <label className="fld" style={{ width: '130px' }}>
                  <input
                    type="number"
                    min="1"
                    placeholder="Max ₹"
                    aria-label="Maximum price"
                    value={maxPrice}
                    onChange={(e) => setMaxPrice(e.target.value)}
                  />
                </label>
                <label className="search" style={{ width: '190px' }}>
                  <input
                    type="search"
                    placeholder="Filter dishes"
                    aria-label="Filter dishes"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                  />
                </label>
              </div>
            </div>
          </div>

          <ErrorBanner message={error} onRetry={loadMenu} />

          {loading ? (
            <LoadingPanel title="Filtering dishes…" />
          ) : dishes.length === 0 ? (
            <EmptyPanel
              title="No matching dishes"
              message="No dishes match your active menu filters."
              action={
                <button
                  type="button"
                  className="btn p sm"
                  onClick={() => {
                    setCategory('All');
                    setVegType('All');
                    setJainOnly(false);
                    setSafeOnly(false);
                    setMaxSpice('');
                    setMaxPrice('');
                    setQuery('');
                  }}
                >
                  Reset filters
                </button>
              }
            />
          ) : (
            <div className="grid3">
              {dishes.map((dish) => (
                <DishCard
                  key={dish.id}
                  dish={dish}
                  restaurantClosed={!restaurant?.is_open_now}
                  onAdd={handleAddDish}
                  addingDishId={addingDishId}
                />
              ))}
            </div>
          )}
        </>
      )}
    </AppLayout>
  );
}

export default MenuPage;
