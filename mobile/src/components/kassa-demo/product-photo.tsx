import React from 'react';
import { Alert, Linking, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { SymbolView } from 'expo-symbols';
import { useKassaSession } from './api';
import { C } from './theme';

const MAX_SIDE = 900;
const MAX_BYTES = 1024 * 1024;

/** The server address for one product's photo. */
export function productPhotoPath(scope: { businessId: string; branchId: string }, productId: string): string {
  return 'inventory/products/' + encodeURIComponent(productId) + '/image?businessId=' +
    encodeURIComponent(scope.businessId) + '&branchId=' + encodeURIComponent(scope.branchId);
}

/**
 * Lets the person take or choose a photo, then makes it small enough to upload:
 * no more than 900 pixels on its long side, saved as a JPEG under 1 MB.
 * Resolves to null if they cancel or refuse permission.
 */
export async function pickProductPhoto(source: 'camera' | 'library'): Promise<File | null> {
  if (source === 'camera') {
    const permission = await ImagePicker.requestCameraPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Camera access needed', 'Allow KASSA to use the camera to take product photos.',
        permission.canAskAgain ? [{ text: 'OK' }] : [{ text: 'Not now', style: 'cancel' }, { text: 'Open settings', onPress: () => { void Linking.openSettings(); } }]);
      return null;
    }
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.9 };
  const picked = source === 'camera'
    ? await ImagePicker.launchCameraAsync(options)
    : await ImagePicker.launchImageLibraryAsync(options);
  const asset = picked.canceled ? null : picked.assets[0];
  if (!asset) return null;
  const wide = (asset.width ?? 0) >= (asset.height ?? 0);
  const longSide = Math.max(asset.width ?? MAX_SIDE, asset.height ?? MAX_SIDE);
  for (const compress of [0.8, 0.6, 0.4]) {
    const context = ImageManipulator.manipulate(asset.uri);
    if (longSide > MAX_SIDE) context.resize(wide ? { width: MAX_SIDE } : { height: MAX_SIDE });
    const rendered = await context.renderAsync();
    const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress });
    const file = new File(saved.uri);
    if ((file.size ?? MAX_BYTES + 1) <= MAX_BYTES) return file;
  }
  throw new Error('That photo could not be made small enough. Try another one.');
}

/** Asks "Take photo" or "Choose from gallery", then hands back the prepared file. */
export function choosePhotoSource(onPicked: (file: File) => void, onError: (message: string) => void): void {
  const run = (source: 'camera' | 'library') => {
    pickProductPhoto(source).then(file => { if (file) onPicked(file); })
      .catch(cause => onError(cause instanceof Error ? cause.message : 'Could not open the photo.'));
  };
  Alert.alert('Product photo', undefined, [
    { text: 'Take photo', onPress: () => run('camera') },
    { text: 'Choose from gallery', onPress: () => run('library') },
    { text: 'Cancel', style: 'cancel' },
  ]);
}

/** A product's photo, or a neutral placeholder when it has none or it cannot be loaded. */
export function ProductPhoto({ product, size = 44, radius = 8, localUri }: {
  product?: { id: string; imageVersion?: string | null } | null; size?: number; radius?: number; localUri?: string | null;
}) {
  const session = useKassaSession();
  const source = localUri ? { uri: localUri } : product ? session.productPhoto(product) : null;
  const box = { width: size, height: size, borderRadius: radius };
  if (!source) {
    return <View style={[s.empty, box]}>
      <SymbolView name={{ ios: 'photo', android: 'image', web: 'image' }} size={Math.round(size * 0.45)} tintColor={C.faint}/>
    </View>;
  }
  return <Image source={source} style={[s.photo, box]} contentFit="cover" transition={120}
    cachePolicy="disk" accessibilityIgnoresInvertColors/>;
}

const s = StyleSheet.create({
  empty: { backgroundColor: C.mint, alignItems: 'center', justifyContent: 'center' },
  photo: { backgroundColor: C.mint },
});
