import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Pressable, StyleSheet, Text, Vibration, View, useWindowDimensions } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useAudioPlayer } from 'expo-audio';
import { SymbolView } from 'expo-symbols';
import { useKassaSession, type CatalogItem } from '@/components/kassa-demo/api';
import { useKassaDemo } from '@/components/kassa-demo/store';
import { C, naira } from '@/components/kassa-demo/theme';
import { KScreen, KButton, KField } from '@/components/kassa-demo/ui';
import { createScanGate, findScanned } from '@/components/kassa-demo/scan-rules';

const SCANNER_DARK = '#0C1423';
const SCANNER_MINT = '#6AEBC2';
// Small visual barcode guide. CameraView beneath it still scans the real camera feed.
const guideBars = [2, 1, 3, 1, 1, 4, 2, 1, 3, 1, 2, 4, 1, 2, 1, 3, 2, 1, 4, 2, 1, 3, 1, 2, 1, 4, 2, 1, 3, 2, 1, 2];

// Continuous scanning: the camera stays on, every recognised product goes
// straight into the sale with a beep and a short vibration, and the cashier
// moves on to the next item without tapping anything. Payment is a separate step.
export default function ScanProduct() {
  const router = useRouter();
  const session = useKassaSession();
  const store = useKassaDemo();
  const scope = session.scope;
  const { height } = useWindowDimensions();
  const [permission, askPermission] = useCameraPermissions();
  const [focused, setFocused] = useState(true);
  const [searching, setSearching] = useState(false);
  const [manual, setManual] = useState('');
  const [error, setError] = useState('');
  // The item most recently added, shown under the camera with quick − / + controls.
  const [lastAddedId, setLastAddedId] = useState<string | null>(null);
  const [torch, setTorch] = useState(false);
  const inFlight = useRef(false);
  const [gate] = useState(() => createScanGate());
  // Codes the catalogue has already been refreshed for, so an item that cannot
  // be sold here is reported once instead of being looked up in a loop.
  const refreshedFor = useRef(new Set<string>());
  const scanBeep = useAudioPlayer(require('../../../assets/sounds/scan-success.wav'));

  // Sound and vibration are optional feedback: a failure must never block a sale.
  const feedback = useCallback((added: boolean) => {
    try { Vibration.vibrate(added ? 60 : [0, 70, 90, 70]); } catch { /* No vibration motor or permission. */ }
    if (!added) return;
    try {
      void scanBeep.seekTo(0).then(() => scanBeep.play()).catch(() => undefined);
    } catch {
      // The product can still be sold with the device muted or audio unavailable.
    }
  }, [scanBeep]);

  // Prices and stock are refreshed whenever the scanner is opened online, because
  // items are matched against the catalogue on this phone to keep scanning instant.
  const refreshCatalog = useRef(store.refreshCatalog);
  useEffect(() => { refreshCatalog.current = store.refreshCatalog; });
  const offlineMode = store.offlineMode;
  useFocusEffect(useCallback(() => {
    setFocused(true);
    if (!offlineMode) void refreshCatalog.current();
    return () => { setFocused(false); setTorch(false); };
  }, [offlineMode]));

  const fail = useCallback((message: string) => { setError(message); feedback(false); }, [feedback]);

  const lookUp = useCallback(async (raw: string, fromCamera = false) => {
    const code = raw.trim();
    if (!code || code.length > 100) return;
    // While a barcode stays in front of the camera it is reported over and over;
    // only the first sighting counts until it has been taken away.
    if (fromCamera && !gate.accept(code, Date.now())) return;
    if (!scope || !session.user) return fail('Sign in and select your branch before scanning.');
    if (store.pendingSale) return fail('A payment is pending. Finish it before scanning more products.');
    if (store.offlineMode && (!store.catalogSavedAt || Date.now() - store.catalogSavedAt > 48 * 60 * 60 * 1000)) {
      return fail('Offline stock is missing or older than 48 hours. Reconnect and refresh your catalogue.');
    }

    const matches = findScanned(store.catalog, code);
    if (matches.length > 1) return fail('More than one product uses this code. Fix the duplicate barcode or SKU before selling it.');
    if (matches.length === 1) {
      const product = matches[0];
      const inSale = store.lines.find(line => line.id === product.id)?.quantity ?? 0;
      if (product.stock <= inSale) return fail('No more stock is available for ' + product.name + '.');
      store.add(product.id);
      setLastAddedId(product.id);
      setError('');
      if (!fromCamera) setManual('');
      feedback(true);
      return;
    }

    if (store.offlineMode) return fail('This code is not in the products saved on this phone. Reconnect to refresh your catalogue.');
    // Not on this phone yet: it may have been added since the catalogue was loaded.
    if (inFlight.current) { gate.forget(code); return; }
    inFlight.current = true;
    setSearching(true);
    try {
      const product = await session.request<CatalogItem>(
        'sales/lookup?businessId=' + encodeURIComponent(scope.businessId) +
        '&branchId=' + encodeURIComponent(scope.branchId) +
        '&code=' + encodeURIComponent(code)
      );
      if (product.stock <= 0) return fail(product.name + ' is out of stock in this branch.');
      if (refreshedFor.current.has(code)) return fail(product.name + ' cannot be added from this phone yet. Pull the latest products from New sale and try again.');
      refreshedFor.current.add(code);
      await store.refreshCatalog();
      // The catalogue now has it. From the camera, the very next sighting adds
      // it; a typed code needs one more tap.
      gate.forget(code);
      setError(fromCamera ? '' : product.name + ' was just loaded. Tap Find product again to add it.');
    } catch (cause) {
      fail(cause instanceof Error ? cause.message : 'Barcode lookup failed. Please retry.');
    } finally {
      setSearching(false);
      inFlight.current = false;
    }
  }, [scope, session, store, gate, fail, feedback]);

  const lastAdded = lastAddedId ? store.catalog.find(item => item.id === lastAddedId) ?? null : null;
  const lastQuantity = lastAdded ? (store.lines.find(line => line.id === lastAdded.id)?.quantity ?? 0) : 0;
  const scannerHeight = Math.min(395, Math.max(265, height * 0.39));
  const cameraOn = focused && !store.pendingSale;

  return <KScreen showBrand={false} showPreviewLabel={false} back={false} nav={false}>
    <View style={s.header}>
      <Text style={s.title}>Scan Product</Text>
      <Pressable accessibilityRole="button" onPress={() => router.replace('/cashier')}
        accessibilityLabel="Back to cashier home" style={s.backHome}>
        <Text style={s.backText}>‹ Back to home</Text>
      </Pressable>
    </View>

    {store.offlineMode && <View style={s.offlineNotice}>
      <Text style={s.offlineNoticeTitle}>OFFLINE SCANNING</Text>
      <Text style={s.offlineNoticeText}>Barcodes are matched to products saved on this phone. Cash sales will sync when online.</Text>
    </View>}

    <View style={[s.cameraFrame, { height: scannerHeight }]}>
      {permission?.granted ? <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        active={cameraOn}
        enableTorch={torch}
        barcodeScannerSettings={{
          barcodeTypes: ['ean13', 'ean8', 'upc_a', 'upc_e', 'code128', 'code39', 'code93', 'itf14', 'qr', 'datamatrix'],
        }}
        onBarcodeScanned={cameraOn ? ({ data }) => { void lookUp(data, true); } : undefined}
        onMountError={() => setError('Camera unavailable. Use the manual barcode field below.')}
      /> : <View style={s.noCamera}>
        <SymbolView name={{ ios: 'barcode.viewfinder', android: 'qr_code_scanner', web: 'qr_code_scanner' }}
          size={52} tintColor={SCANNER_MINT} />
        <Text style={s.noCameraText}>{permission === null
          ? 'Checking camera permissions…'
          : 'Allow camera access to scan products.'}</Text>
        {!!permission && !permission.granted && <Pressable accessibilityRole="button"
          onPress={() => { void (permission.canAskAgain ? askPermission() : Linking.openSettings()).catch(() => setError('Unable to open camera permissions. You can enter the barcode manually below.')); }} style={({ pressed }) => [s.allowCamera, pressed && s.pressed]}>
          <Text style={s.allowText}>{permission.canAskAgain ? 'Allow camera' : 'Open camera settings'}</Text>
        </Pressable>}
      </View>}
      {permission?.granted && <>
      <View pointerEvents="none" style={s.cameraShade}/>
      <View pointerEvents="none" style={s.frameGuide}>
        <View style={s.cornerTL}/><View style={s.cornerTR}/>
        <View style={s.cornerBL}/><View style={s.cornerBR}/>
        <View style={s.guideCenter}>
          <View style={s.barcodeGuide}>
            {guideBars.map((bar, i) => <View key={i} style={{
              width: bar, height: i % 5 === 0 ? 47 : 41, backgroundColor: '#FFFFFF',
              opacity: 0.7, marginHorizontal: 1,
            }}/>)}
          </View>
          <View style={s.laserLine}/>
        </View>
        <View style={s.guideCaption}>
          <Text style={s.guideText}>
            {store.pendingSale ? 'Finish the pending payment first' : 'Point at a barcode'}
          </Text>
          <Text style={s.guideSubtext}>Each item is added automatically. Keep scanning.</Text>
        </View>
      </View>
      </>}
    </View>

    {permission?.granted && <View style={s.cameraActions}>
      <Pressable accessibilityRole="button" accessibilityLabel={torch ? 'Turn off flashlight' : 'Turn on flashlight'}
        onPress={() => setTorch(on => !on)} style={[s.roundAction, torch && s.roundActionActive]}>
        <SymbolView name={{ ios: 'bolt.fill', android: 'flash_on', web: 'flash_on' }}
          size={20} tintColor={torch ? SCANNER_DARK : '#D2DBE6'}/>
      </Pressable>
      <View style={s.scanningStatus}>
        <SymbolView name={{ ios: 'barcode.viewfinder', android: 'barcode_scanner', web: 'barcode_scanner' }}
          size={20} tintColor={SCANNER_MINT}/>
        <Text style={s.scanningStatusText}>{searching ? 'Searching' : cameraOn ? 'Scanning' : 'Paused'}</Text>
      </View>
      <View style={s.saleBadge} accessibilityLabel={store.count + ' items in this sale'}>
        <Text style={s.saleBadgeText}>{store.count}</Text>
      </View>
    </View>}

    {error ? <View style={s.messageBox} accessibilityLiveRegion="polite">
      <Text style={s.errorText}>{error}</Text>
      <Text style={s.errorHint}>The scanner is still on. Scan the next item or enter the code below.</Text>
    </View> : null}

    {!error && lastAdded && lastQuantity > 0 && <View style={s.addedStrip} accessibilityLiveRegion="polite">
      <SymbolView name={{ ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' }}
        size={22} tintColor={C.green}/>
      <View style={s.addedText}>
        <Text style={s.addedName} numberOfLines={1}>{lastAdded.name} added</Text>
        <Text style={s.addedDetail}>{naira(lastAdded.price)} each · {lastQuantity} in this sale</Text>
      </View>
      <View style={s.qtyBox}>
        <Pressable accessibilityRole="button" accessibilityLabel={'Remove one ' + lastAdded.name}
          onPress={() => store.subtract(lastAdded.id)} style={s.qtyButton}>
          <Text style={s.qtySymbol}>−</Text>
        </Pressable>
        <Text style={s.qtyNumber}>{lastQuantity}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={'Add one ' + lastAdded.name}
          onPress={() => store.add(lastAdded.id)} disabled={lastQuantity >= lastAdded.stock}
          style={[s.qtyButton, s.qtyPlus, lastQuantity >= lastAdded.stock && s.qtyDisabled]}>
          <Text style={s.qtyPlusSymbol}>+</Text>
        </Pressable>
      </View>
    </View>}

    <View style={s.payBar}>
      <View style={s.payBarText}>
        <Text style={s.saleItemCount}>{store.count} {store.count === 1 ? 'item' : 'items'}</Text>
        <Text style={s.saleTotalAmount} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}
          accessibilityLabel={'Current sale total ' + naira(store.total)}>{naira(store.total)}</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Review the sale and take payment"
        disabled={!store.count}
        onPress={() => router.push({ pathname: '/cashier/review-sale', params: { from: 'scan' } })}
        style={[s.payButton, !store.count && s.proceedDisabled]}>
        <Text style={[s.proceedText, !store.count && s.proceedTextDisabled]}>Review & pay</Text>
      </Pressable>
    </View>
    <Text style={s.payHint}>
      {store.count ? 'Quantities, discount and payment are on the next screen.' : 'No items yet. Scan a barcode to begin.'}
    </Text>

    <View style={s.manualSection}>
      <Text style={s.manualTitle}>Enter barcode or SKU manually</Text>
      <KField label="Product code" value={manual} onChangeText={setManual}
        placeholder="Enter product barcode or SKU"/>
      <KButton text={searching ? 'Searching…' : 'Find product'}
        disabled={!manual.trim() || searching || !!store.pendingSale}
        onPress={() => { void lookUp(manual); }}/>
    </View>
  </KScreen>;
}

const s = StyleSheet.create({
  header: { marginBottom: 18 },
  title: { color: C.title, fontWeight: '800', fontSize: 22 },
  backHome: { paddingVertical: 8, alignSelf: 'flex-start' },
  backText: { color: C.green, fontSize: 14, fontWeight: '800' },
  offlineNotice: { backgroundColor: C.mint, borderColor: C.mintBorder, borderWidth: 1, borderRadius: 8, padding: 12, marginBottom: 13 },
  offlineNoticeTitle: { color: C.greenDark, fontSize: 12, fontWeight: '800', letterSpacing: 0.3 },
  offlineNoticeText: { color: C.muted, fontSize: 13, lineHeight: 18, marginTop: 3 },
  cameraFrame: { marginHorizontal: -24, overflow: 'hidden', position: 'relative', backgroundColor: SCANNER_DARK },
  cameraShade: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(12,20,35,0.12)' },
  noCamera: { ...StyleSheet.absoluteFill, justifyContent: 'center', alignItems: 'center', padding: 25 },
  noCameraText: { color: '#FFFFFF', textAlign: 'center', fontSize: 15, lineHeight: 22, marginTop: 14, maxWidth: 260 },
  allowCamera: { backgroundColor: SCANNER_MINT, borderRadius: 9, paddingHorizontal: 24, paddingVertical: 14, minHeight: 48, justifyContent: 'center', alignItems: 'center', marginTop: 18 },
  pressed: { opacity: 0.85 },
  allowText: { color: SCANNER_DARK, fontWeight: '800', fontSize: 15 },
  frameGuide: { position: 'absolute', left: 27, right: 27, top: 22, bottom: 22 },
  cornerTL: { position: 'absolute', left: 0, top: 0, width: 37, height: 37, borderLeftWidth: 3, borderTopWidth: 3, borderColor: SCANNER_MINT, borderTopLeftRadius: 9 },
  cornerTR: { position: 'absolute', right: 0, top: 0, width: 37, height: 37, borderRightWidth: 3, borderTopWidth: 3, borderColor: SCANNER_MINT, borderTopRightRadius: 9 },
  cornerBL: { position: 'absolute', left: 0, bottom: 0, width: 37, height: 37, borderLeftWidth: 3, borderBottomWidth: 3, borderColor: SCANNER_MINT, borderBottomLeftRadius: 9 },
  cornerBR: { position: 'absolute', right: 0, bottom: 0, width: 37, height: 37, borderRightWidth: 3, borderBottomWidth: 3, borderColor: SCANNER_MINT, borderBottomRightRadius: 9 },
  guideCenter: { alignItems: 'center', justifyContent: 'center', position: 'absolute', top: '35%', width: '100%' },
  barcodeGuide: { height: 48, flexDirection: 'row', alignItems: 'center', opacity: 0.65 },
  laserLine: { height: 2, backgroundColor: SCANNER_MINT, width: '83%', marginTop: -21 },
  guideCaption: { alignItems: 'center', position: 'absolute', bottom: 4, width: '100%', gap: 4 },
  guideText: { color: '#EEF3F6', fontSize: 13, textAlign: 'center', fontWeight: '700' },
  guideSubtext: { color: '#ABB9C7', fontSize: 12, textAlign: 'center' },
  cameraActions: { backgroundColor: SCANNER_DARK, marginHorizontal: -24, paddingTop: 18, paddingBottom: 22, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 28 },
  roundAction: { height: 45, width: 45, borderRadius: 23, backgroundColor: '#252F43', justifyContent: 'center', alignItems: 'center' },
  roundActionActive: { backgroundColor: SCANNER_MINT },
  scanningStatus: { alignItems: 'center', justifyContent: 'center', gap: 4, width: 90 },
  scanningStatusText: { fontSize: 11, color: '#BDC9D4' },
  messageBox: { borderRadius: 9, backgroundColor: '#FFF3ED', borderWidth: 1, borderColor: '#F8D1BF', padding: 12, marginTop: 14 },
  errorText: { color: C.danger, fontSize: 13, lineHeight: 19 },
  qtyBox: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  qtyButton: { backgroundColor: '#EDF1F2', minWidth: 29, height: 30, borderRadius: 6, alignItems: 'center', justifyContent: 'center' },
  qtyDisabled: { opacity: 0.45 },
  qtySymbol: { fontSize: 20, fontWeight: '700', color: C.green },
  qtyNumber: { minWidth: 18, textAlign: 'center', fontWeight: '800', color: C.title, fontSize: 14 },
  qtyPlus: { backgroundColor: C.green },
  qtyPlusSymbol: { fontSize: 19, fontWeight: '800', color: C.white },
  saleItemCount: { fontWeight: '800', color: C.green, fontSize: 13 },
  saleTotalAmount: { color: C.green, fontSize: 21, fontWeight: '800', maxWidth: '69%', textAlign: 'right', flexShrink: 1 },
  proceedDisabled: { backgroundColor: '#DCE7E2' },
  proceedText: { fontSize: 15, fontWeight: '800', color: C.white },
  proceedTextDisabled: { color: '#455C51' },
  errorHint: { color: C.muted, fontSize: 12, marginTop: 6 },
  saleBadge: { height: 45, minWidth: 45, paddingHorizontal: 10, borderRadius: 23, backgroundColor: SCANNER_MINT, justifyContent: 'center', alignItems: 'center' },
  saleBadgeText: { color: SCANNER_DARK, fontWeight: '800', fontSize: 16 },
  addedStrip: { marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1.5, borderColor: C.green, backgroundColor: '#F1FBF7', borderRadius: 12, padding: 12 },
  addedText: { flex: 1, minWidth: 0 },
  addedName: { color: C.title, fontWeight: '800', fontSize: 14 },
  addedDetail: { color: C.muted, fontSize: 12, marginTop: 3 },
  payBar: { marginTop: 16, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, backgroundColor: C.white, borderColor: C.border, borderWidth: 1, borderRadius: 12 },
  payBarText: { flex: 1, minWidth: 0 },
  payButton: { borderRadius: 8, backgroundColor: C.green, paddingVertical: 14, paddingHorizontal: 20, alignItems: 'center' },
  payHint: { color: C.muted, fontSize: 12, marginTop: 8, marginBottom: 6 },
  manualSection: { marginTop: 8, marginBottom: 16 },
  manualTitle: { fontSize: 16, fontWeight: '800', color: C.title, marginBottom: 14 },
});
