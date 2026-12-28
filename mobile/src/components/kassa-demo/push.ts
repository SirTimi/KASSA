import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';

// Push notifications for low-stock alerts. Everything here is best effort: a
// phone without notification services, or a person who says no, simply does
// not get pushes. The alerts are still under the bell and on the home screen.

// A notification that arrives while the app is open is shown as a banner too.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false,
  }),
});

let registeredToken: string | null = null;
/** The token last sent to the server from this phone, so sign-out can withdraw it. */
export function registeredPushToken(): string | null { return registeredToken; }
export function forgetPushToken(): void { registeredToken = null; }

/**
 * Asks permission if it has not been asked, and returns this phone's push
 * token. Returns null on simulators, on the web, when permission is refused,
 * or when the build has no notification credentials.
 */
export async function getPushToken(): Promise<string | null> {
  try {
    if (Platform.OS === 'web' || !Device.isDevice) return null;
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('stock', {
        name: 'Stock alerts', importance: AndroidImportance.HIGH,
        description: 'Products that have reached their low-stock level',
      });
    }
    let permission = await Notifications.getPermissionsAsync();
    if (!permission.granted && permission.canAskAgain) permission = await Notifications.requestPermissionsAsync();
    if (!permission.granted) return null;
    const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    if (!projectId) return null;
    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    return /^Expo(?:nent)?PushToken\[.+\]$/.test(token) ? token : null;
  } catch {
    return null;
  }
}

type Request = <T>(path: string, body?: unknown, method?: 'GET' | 'POST' | 'PATCH' | 'DELETE') => Promise<T>;

/** Registers this phone for the signed-in owner. Safe to call on every app start. */
export async function registerForPush(request: Request, businessId: string): Promise<boolean> {
  const token = await getPushToken();
  if (!token || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return false;
  try {
    await request('notifications/devices', { token, platform: Platform.OS, businessId }, 'POST');
    registeredToken = token;
    return true;
  } catch {
    return false;
  }
}

/** True when a tapped notification is a stock alert, which opens Inventory. */
export function isStockAlert(response: Notifications.NotificationResponse): boolean {
  return response.notification.request.content.data?.type === 'low-stock';
}
