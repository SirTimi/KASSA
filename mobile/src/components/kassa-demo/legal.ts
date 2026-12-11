import { Alert, Linking } from 'react-native';

export type LegalPage = 'privacy' | 'terms' | 'delete-account';

export async function openLegalPage(page: LegalPage) {
  try {
    await Linking.openURL('https://kassa.com.ng/' + page);
  } catch {
    Alert.alert('Unable to open page', 'Open https://kassa.com.ng/' + page + ' in your browser.');
  }
}
