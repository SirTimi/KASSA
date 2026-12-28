import { useEffect } from 'react';
import { useRouter } from 'expo-router';
import * as Notifications from 'expo-notifications';
import { useKassaSession } from './api';
import { isStockAlert, registerForPush } from './push';

/**
 * Mounted once for the signed-in part of the app. Owners' phones are
 * registered for low-stock alerts; tapping an alert opens Inventory.
 * Renders nothing.
 */
export function PushRegistration() {
  const { scope, user, request } = useKassaSession();
  const router = useRouter();
  const businessId = scope?.businessId;
  const isOwner = scope?.myRole === 'Owner';
  const userId = user?.id;

  useEffect(() => {
    // Only owners are asked for notification permission, because only owners are sent alerts.
    if (!businessId || !isOwner || !userId) return;
    void registerForPush(request, businessId);
  }, [businessId, isOwner, userId, request]);

  useEffect(() => {
    const subscription = Notifications.addNotificationResponseReceivedListener(response => {
      if (isStockAlert(response)) router.push('/cashier/inventory');
    });
    return () => subscription.remove();
  }, [router]);

  return null;
}
