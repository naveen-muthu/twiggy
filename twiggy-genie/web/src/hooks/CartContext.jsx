import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  addCartItem,
  clearCart as clearCartApi,
  getCart,
  removeCartItem,
  updateCartDelivery,
  updateCartItemQuantity,
} from '../services/cartService';
import { useAuth } from './AuthContext';

const EMPTY_CART = {
  cart: null,
  restaurant: null,
  items: [],
  summary: {
    item_count: 0,
    subtotal: 0,
    delivery_fee: 0,
    service_fee: 0,
    tax_amount: 0,
    total_amount: 0,
    estimated_prep_minutes: 0,
    estimated_travel_minutes: 0,
    estimated_eta_minutes: 0,
  },
};

const CartContext = createContext(null);

export function CartProvider({ children }) {
  const { isAuthenticated, user } = useAuth();
  const [cartData, setCartData] = useState(EMPTY_CART);
  const [loading, setLoading] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState('');

  const refreshCart = useCallback(async () => {
    if (!isAuthenticated) {
      setCartData(EMPTY_CART);
      return EMPTY_CART;
    }
    setLoading(true);
    setError('');
    try {
      const data = await getCart();
      setCartData(data);
      return data;
    } catch (err) {
      setError(err.message || 'Unable to load your cart.');
      return EMPTY_CART;
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    if (isAuthenticated && user?.id) {
      refreshCart();
    } else {
      setCartData(EMPTY_CART);
      setError('');
    }
  }, [isAuthenticated, user?.id, refreshCart]);

  const addItem = useCallback(async (params) => {
    setMutating(true);
    setError('');
    try {
      const data = await addCartItem(params);
      setCartData(data);
      return data;
    } finally {
      setMutating(false);
    }
  }, []);

  const setQuantity = useCallback(async (dishId, quantity) => {
    setMutating(true);
    setError('');
    try {
      const data = await updateCartItemQuantity(dishId, quantity);
      setCartData(data);
      return data;
    } finally {
      setMutating(false);
    }
  }, []);

  const removeItem = useCallback(async (dishId) => {
    setMutating(true);
    setError('');
    try {
      const data = await removeCartItem(dishId);
      setCartData(data);
      return data;
    } finally {
      setMutating(false);
    }
  }, []);

  const clearCart = useCallback(async () => {
    setMutating(true);
    setError('');
    try {
      const data = await clearCartApi();
      setCartData(data);
      return data;
    } finally {
      setMutating(false);
    }
  }, []);

  const setDelivery = useCallback(async (payload) => {
    setMutating(true);
    setError('');
    try {
      const data = await updateCartDelivery(payload);
      setCartData(data);
      return data;
    } finally {
      setMutating(false);
    }
  }, []);

  const resetLocalCart = useCallback(() => {
    setCartData(EMPTY_CART);
    setError('');
  }, []);

  return (
    <CartContext.Provider
      value={{
        ...cartData,
        itemCount: cartData.summary?.item_count || 0,
        loading,
        mutating,
        error,
        refreshCart,
        addItem,
        setQuantity,
        removeItem,
        clearCart,
        setDelivery,
        resetLocalCart,
      }}
    >
      {children}
    </CartContext.Provider>
  );
}

export function useCart() {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart must be used inside CartProvider');
  return ctx;
}
