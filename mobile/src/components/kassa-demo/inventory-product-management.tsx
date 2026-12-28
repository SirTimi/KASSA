import React, { useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useKassaSession, type KassaScope } from './api';
import { KCard, KField } from './ui';
import { C } from './theme';
import { DropdownFilter } from './dropdown-filter';
import { InlineNotice, SmallAction } from './business-ui';
import { isCalendarDate } from './stock-alerts';
import type { File } from 'expo-file-system';
import { choosePhotoSource, ProductPhoto, productPhotoPath } from './product-photo';

type Product = {
  id: string; name: string; sku: string; barcode: string | null; categoryId: string | null;
  brand: string | null; unit: string | null; description: string | null;
  price: string; costPrice: string | null; stock: number; lowStockThreshold: number; archivedAt: string | null;
  expiryDate?: string | null; imageVersion?: string | null;
};
type Props = {
  product: Product; scope: KassaScope; categories: { id: string; name: string; status: string }[];
  onClose: () => void; onSaved: () => void;
};
const moneyPattern = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/;

export default function InventoryProductManagement({ product, scope, categories, onClose, onSaved }: Props) {
  const session = useKassaSession();
  const [mode, setMode] = useState<'edit' | 'stock'>('edit');
  const [form, setForm] = useState({
    name: product.name, sku: product.sku, barcode: product.barcode ?? '',
    categoryId: product.categoryId ?? '', brand: product.brand ?? '', unit: product.unit ?? '',
    description: product.description ?? '', sellingPrice: product.price,
    costPrice: product.costPrice ?? '', lowStockThreshold: String(product.lowStockThreshold),
    expiryDate: product.expiryDate ?? '',
  });
  const [quantity, setQuantity] = useState(String(product.stock));
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [imageVersion, setImageVersion] = useState(product.imageVersion ?? null);
  const [photoChanged, setPhotoChanged] = useState(false);
  // A photo change is saved at once; the list behind is refreshed when this closes.
  const close = () => { if (photoChanged) onSaved(); else onClose(); };
  async function savePhoto(file: File) {
    if (busy) return;
    setBusy(true); setError('');
    try {
      await session.uploadReceipt(productPhotoPath(scope, product.id), file);
      setImageVersion(String(Date.now())); setPhotoChanged(true);
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'The photo could not be saved.'); }
    finally { setBusy(false); }
  }
  function removePhoto() {
    if (busy) return;
    Alert.alert('Remove this photo?', undefined, [
      { text: 'Keep', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => {
        setBusy(true); setError('');
        session.request(productPhotoPath(scope, product.id), undefined, 'DELETE')
          .then(() => { setImageVersion(null); setPhotoChanged(true); })
          .catch(cause => setError(cause instanceof Error ? cause.message : 'The photo could not be removed.'))
          .finally(() => setBusy(false));
      } },
    ]);
  }
  const activeCategories = categories.filter(c => c.status === 'Active');
  async function save(action: 'edit' | 'archive' | 'adjust-stock', data: Record<string, unknown>) {
    if (busy) return;
    if (session.scope?.businessId !== scope.businessId || session.scope?.branchId !== scope.branchId || session.scope?.myRole !== 'Owner') return setError('The selected branch changed. Close and reopen this form.');
    setBusy(true); setError('');
    try {
      await session.request('inventory/products/' + encodeURIComponent(product.id) + (action === 'edit' ? '' : '/' + action), {
        ...data, businessId: scope.businessId, branchId: scope.branchId,
      }, action === 'adjust-stock' ? 'POST' : 'PATCH');
      onSaved();
      Alert.alert('Product updated', 'Your changes have been saved.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Unable to save product.'); }
    finally { setBusy(false); }
  }
  function saveDetails() {
    if (!form.name.trim() || !form.sku.trim() || !form.categoryId) return setError('Name, SKU and category are required.');
    if (!moneyPattern.test(form.sellingPrice.trim()) || (form.costPrice.trim() && !moneyPattern.test(form.costPrice.trim()))) return setError('Enter valid prices with up to two decimal places.');
    if (!/^\d+$/.test(form.lowStockThreshold) || Number(form.lowStockThreshold) > 100000000) return setError('Enter a valid whole low-stock threshold.');
    if (form.expiryDate.trim() && !isCalendarDate(form.expiryDate.trim())) return setError('Enter the expiry date as YYYY-MM-DD, or leave it empty.');
    void save('edit', { ...form, expiryDate: form.expiryDate.trim(), sellingPrice: form.sellingPrice.trim(), costPrice: form.costPrice.trim() || null, lowStockThreshold: Number(form.lowStockThreshold) });
  }
  function correctStock() {
    if (!/^\d+$/.test(quantity) || Number(quantity) > 100000000 || !reason.trim()) return setError('Enter a valid whole stock count and a reason.');
    void save('adjust-stock', { expectedStock: product.stock, correctedStock: Number(quantity), reason: reason.trim() });
  }
  const fields = [
    ['name', 'Product name', 200], ['sku', 'SKU', 100], ['barcode', 'Barcode', 100],
    ['brand', 'Brand', 120], ['unit', 'Unit', 50], ['description', 'Description', 1000],
    ['sellingPrice', 'Selling price (₦)', 15], ['costPrice', 'Cost price (₦)', 15],
    ['lowStockThreshold', 'Low-stock threshold', 9],
    ['expiryDate', 'Expiry date (YYYY-MM-DD, optional)', 10],
  ] as const;
  return <Modal visible animationType="slide" onRequestClose={() => { if (!busy) close(); }}>
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <KCard>
        <View style={styles.row}><Text style={styles.title}>{product.archivedAt ? 'Restore product' : 'Manage product'}</Text><SmallAction label="Close" secondary disabled={busy} onPress={close}/></View>
        <Text style={styles.note}>{product.name} · {scope.branchName}</Text>
        {product.archivedAt ? <>
          <Text style={styles.note}>Restore this product to all branches? Stock and sales history will remain unchanged.</Text>
          <SmallAction label={busy ? 'Saving…' : 'Restore product'} disabled={busy} onPress={() => { void save('archive', { archived: false }); }}/>
        </> : <>
          <View style={styles.row}>
            <SmallAction label="Edit details" secondary={mode !== 'edit'} disabled={busy} onPress={() => { setMode('edit'); setError(''); }}/>
            <SmallAction label="Correct stock" secondary={mode !== 'stock'} disabled={busy} onPress={() => { setMode('stock'); setError(''); }}/>
          </View>
          {mode === 'edit' ? <>
            <View style={styles.photoRow}>
              <ProductPhoto size={72} radius={10} product={imageVersion ? { id: product.id, imageVersion } : null}/>
              <View style={{ gap: 8 }}>
                <SmallAction secondary disabled={busy} label={imageVersion ? 'Change photo' : 'Add photo'}
                  onPress={() => choosePhotoSource(file => { void savePhoto(file); }, setError)}/>
                {!!imageVersion && <SmallAction secondary disabled={busy} label="Remove photo" onPress={removePhoto}/>}
              </View>
            </View>
            <Text style={styles.note}>Product details apply across all branches.</Text>
            {fields.map(([key, label, maxLength]) => <KField key={key} label={label} value={form[key]}
              onChangeText={v => { if (!busy) setForm(f => ({ ...f, [key]: v.slice(0, maxLength) })); }}/>)}
            <DropdownFilter label="Category" value={activeCategories.find(c => c.id === form.categoryId)?.name ?? 'Select active category'}
              options={activeCategories.map(c => c.name)} onChange={name => { if (!busy) setForm(f => ({ ...f, categoryId: activeCategories.find(c => c.name === name)?.id ?? '' })); }}/>
            <SmallAction label={busy ? 'Saving…' : 'Save changes'} disabled={busy} onPress={saveDetails}/>
          </> : <>
            <Text style={styles.note}>Current branch stock: {product.stock}. Enter the actual counted stock, not the difference.</Text>
            <KField label="Corrected stock" keyboardType="numeric" value={quantity} onChangeText={v => { if (!busy) setQuantity(v); }}/>
            <KField label="Reason for correction" value={reason} onChangeText={v => { if (!busy) setReason(v.slice(0, 500)); }}/>
            <SmallAction label={busy ? 'Saving…' : 'Confirm stock correction'} disabled={busy} onPress={correctStock}/>
          </>}
          <View style={styles.archive}>
            <SmallAction label="Archive product" secondary disabled={busy} onPress={() => Alert.alert('Archive product?', 'This removes the product from sales across all branches. Stock and transaction history are retained.', [
              { text: 'Cancel', style: 'cancel' },
              { text: 'Archive', style: 'destructive', onPress: () => { void save('archive', { archived: true }); } },
            ])}/>
          </View>
        </>}
        {!!error && <InlineNotice warning text={error}/>}
      </KCard>
    </ScrollView>
  </Modal>;
}
const styles = StyleSheet.create({
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: 14, marginBottom: 12 },
  screen: { flex: 1, backgroundColor: C.white },
  content: { padding: 16, paddingTop: 48, paddingBottom: 48 },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 14 },
  title: { color: C.title, fontWeight: '800', fontSize: 18 },
  note: { color: C.muted, fontSize: 13, marginBottom: 15 },
  archive: { marginTop: 20, marginBottom: 10 },
});
