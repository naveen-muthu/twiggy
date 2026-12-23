import { useProfile } from '../hooks/ProfileContext';
import { formatInr } from '../services/apiClient';
import { getDishImage } from '../services/dishImages';
import { evaluateDishHealthClient } from '../services/healthAdvisories';

/**
 * Reusable dish card:
 * - Priority 1: Renders verified high-quality culinary photography when matched in dishImages.js
 * - Shows dietary/allergen guardrails AND health-condition advisories clearly
 */
function DishCard({ dish, restaurantClosed, onAdd, addingDishId }) {
  const { profile } = useProfile();
  const isUnsafe = dish.safety && dish.safety.safe === false;
  const isAdding = addingDishId === (dish.id || dish.dish_id);
  const dishId = dish.id || dish.dish_id;
  const spiceLabel = dish.spice_level === 0 ? 'Non-spicy (0)' : `Spice ${dish.spice_level}/5`;
  const dishPhoto = getDishImage(dishId);
  const health = evaluateDishHealthClient(dish, profile?.extra_dietary_tags || []);

  return (
    <div className="pan dish">
      <div>
        {dishPhoto ? (
          <>
            <div className="dish-thumb-wrap">
              <img src={dishPhoto} alt={dish.name} loading="lazy" />
            </div>
            <div className="row" style={{ marginBottom: '6px' }}>
              <span className="tag">{dishId}</span>
              <span className="star-accent">★ {Number(dish.rating).toFixed(1)}</span>
            </div>
            <h4>{dish.name}</h4>
          </>
        ) : (
          <div className="dish-text-blank">
            <div className="row">
              <span className="tag">{dishId}</span>
              <span className="star-accent">★ {Number(dish.rating).toFixed(1)}</span>
            </div>
            <h4>{dish.name}</h4>
          </div>
        )}

        <p>
          {dish.restaurant_name ? `${dish.restaurant_name} · ` : ''}
          Prep {dish.prep_minutes} min · {spiceLabel}
        </p>

        <div className="tags">
          <span className="tag">{dish.veg_type || dish.vegetarian_status}</span>
          {dish.jain_friendly && <span className="tag open">Jain-friendly</span>}
          {dish.allergens?.map((a) => (
            <span key={a} className="tag">
              {a}
            </span>
          ))}
          {isUnsafe && (
            <span className="tag g">
              {dish.safety.violations?.[0]?.code === 'ALLERGEN_CONFLICT'
                ? 'Allergen conflict'
                : 'Diet restricted'}
            </span>
          )}
          {health.has_warnings && (
            <span className="tag warn" title={health.warnings.map((w) => w.reason).join(' ')}>
              ⚠ Health advisory
            </span>
          )}
        </div>

        {health.has_warnings && (
          <p className="health-warn-text">
            {health.warnings[0].label}: {health.warnings[0].reason}
          </p>
        )}
      </div>

      <div className="row" style={{ marginTop: 'auto', paddingTop: '8px' }}>
        <div>
          <span className="dish-price">{formatInr(dish.price)}</span>
          <div className="fine" style={{ margin: '2px 0 0', fontSize: '11px' }}>
            {dish.allergens?.length > 0
              ? `Contains: ${dish.allergens.join(', ')}`
              : 'No listed allergens'}
          </div>
        </div>
        <button
          type="button"
          className="add-circle-btn"
          disabled={restaurantClosed || isUnsafe || isAdding}
          onClick={() => onAdd({ ...dish, id: dishId })}
        >
          {restaurantClosed ? 'Closed' : isUnsafe ? 'Restricted' : isAdding ? 'Adding…' : '+ Add'}
        </button>
      </div>
    </div>
  );
}

export default DishCard;
