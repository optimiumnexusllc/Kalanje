import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { api } from './api';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: true }),
});

/** Demande l'autorisation, récupère le jeton Expo et l'enregistre côté serveur. */
export async function registerForPush() {
  if (!Device.isDevice) return null;
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', { name: 'Kalanje', importance: Notifications.AndroidImportance.HIGH, lightColor: '#1e3a8a' });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return null;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
  try {
    const token = (await Notifications.getExpoPushTokenAsync(projectId && !projectId.startsWith('REMPLACER') ? { projectId } : undefined)).data;
    await api.patch('/auth/me/preferences', { pushToken: token });
    return token;
  } catch {
    return null; // projet EAS non configuré : notifications in-app et SMS restent actives
  }
}
