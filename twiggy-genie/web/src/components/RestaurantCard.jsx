import { Link } from 'react-router-dom';
import { getCuisineImage } from '../services/dishImages';

/**
 * Reusable restaurant card showing verified cuisine photography when matched,
 * or clean blank warm cream typographic header for cuisines without stock photos.
 */
function RestaurantCard({ restaurant }) {
  const priceMarks = '₹'.repeat(Math.max(1, Math.min(4, Number(restaurant.price_band || 2))));
  const cuisinePhoto = getCuisineImage(restaurant.cuisine, restaurant.id);

  return (
    <Link className="pan rcard lnk" to={`/restaurants/${restaurant.id}`}>
      {cuisinePhoto ? (
        <div className="art">
          <img src={cuisinePhoto} alt={restaurant.cuisine} loading="lazy" />
        </div>
      ) : (
        <div className="art art-text-only">
          <span className="cuisine-word">{restaurant.cuisine}</span>
        </div>
      )}
      <div className="cb">
        <div className="row">
          <b>{restaurant.name}</b>
          <span className={`tag ${restaurant.is_open_now ? 'open' : 'g'}`}>
            {restaurant.is_open_now ? 'Open' : 'Closed'}
          </span>
        </div>
        <span>
          {restaurant.cuisine} · {restaurant.city} · {priceMarks}
        </span>
        <span>
          <strong className="star-accent">★ {Number(restaurant.rating).toFixed(1)}</strong> · ~
          {restaurant.estimated_min_eta_minutes} min · {restaurant.open_hours}
        </span>
      </div>
    </Link>
  );
}

export default RestaurantCard;
