import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Back to the KASSA app | KASSA",
  description: "Return to the KASSA app after paying for a subscription.",
  robots: { index: false },
};

// Where the payment page sends an owner who started checkout in the mobile
// app. It shows no account details and needs no sign-in: the app itself asks
// the server whether the payment arrived.
export default function AppReturnPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-gray-50 p-6">
      <div className="w-full max-w-sm rounded-2xl border border-gray-200 bg-white p-7 text-center shadow-sm">
        <p className="text-2xl font-extrabold tracking-tight text-emerald-800">KASSA</p>
        <h1 className="mt-5 text-xl font-bold text-gray-900">You&apos;re done here</h1>
        <p className="mt-3 text-sm leading-6 text-gray-600">
          Go back to the KASSA app. It checks your payment and shows your plan under
          Settings, Subscription &amp; Billing.
        </p>
        <a href="kassa://cashier/settings?section=billing"
          className="mt-6 inline-block w-full rounded-lg bg-emerald-700 px-4 py-3 text-sm font-semibold text-white hover:bg-emerald-800">
          Open the KASSA app
        </a>
        <p className="mt-4 text-xs leading-5 text-gray-500">
          If the button does nothing, close this page and open KASSA yourself.
          If you left without paying, nothing was charged.
        </p>
      </div>
    </main>
  );
}
