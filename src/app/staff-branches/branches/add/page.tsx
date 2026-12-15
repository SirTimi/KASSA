"use client";

import KassaHeaderActions from "@/components/KassaHeaderActions";
import { useSelectedBranchName } from "@/lib/browser-state";
 
import { useRouter } from "next/navigation";
import { useState,useEffect } from "react";
import Link from "next/link";
import KassaSidebar from "@/components/KassaSidebar";
import { Loader2, Menu } from "lucide-react";
import { createBranch, staffContext } from "@/lib/staff-branches-client";
 
export default function AddBranchPage() {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [businessId, setBusinessId] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    staffContext().then((context) => {
      if (active) setBusinessId(context.businessId);
    }).catch((cause) => {
      if (active) setError(cause instanceof Error ? cause.message : "Unable to load your business.");
    });
    return () => { active = false; };
  }, []);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [form, setForm] = useState({
    name: "",
    code: "",
    phone: "",
    address: "",
    city: "",
    state: "",
    status: "Active",
  });
 
  const handleSave = async () => {
    if (saving || !businessId) return;
    if (!form.name.trim() || !form.code.trim() || !form.address.trim() ||
        !form.city.trim() || !form.state.trim()) {
      setError("Fill in the branch name, code, address, city and region.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await createBranch({
        businessId, name: form.name.trim(), code: form.code.trim(),
        phone: form.phone.trim(), address: form.address.trim(),
        city: form.city.trim(), state: form.state.trim(),
        isActive: form.status === "Active",
      });
      router.replace("/staff-branches?added=branch");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to create branch.");
    } finally {
      setSaving(false);
    }
  };
 
  const handleChange = (field: keyof typeof form, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
  };

// Branch selected from the dashboard
      const selectedBranch = useSelectedBranchName();
    
  return (
    <div className="min-h-screen bg-gray-50">
      <KassaSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
 
      <main className="lg:ml-[198px] ">
         {/* Header */}
                <header className="flex min-h-[80px] items-center justify-between gap-4 border-b border-[#E5E7EB] bg-white px-4 py-4 sm:px-6 lg:px-8">
                  <div className="flex min-w-0 items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setSidebarOpen(true)}
                      className="shrink-0 rounded-md p-1.5 text-[#374151] transition hover:bg-[#F3F4F6] lg:hidden"
                      aria-label="Open menu"
                    >
                      <Menu size={22} />
                    </button>
        
                    <h1 className="truncate text-[18px] font-bold text-[#182033] sm:text-[20px] lg:text-[21px]">
                        Add branch
                    </h1>
                  </div>
        
                  <div className="flex shrink-0 items-center gap-3 sm:gap-5">
                      {/* Branch display - no dropdown */}
                    <div className="hidden w-[130px] sm:block sm:w-[150px] lg:w-[162px]">
                      <div className="flex h-[34px] w-full items-center justify-between rounded-[9px] border border-[#D8DCE3] bg-white px-3 text-[12px] text-[#374151] sm:text-[13px]">
                        <span className="truncate">{selectedBranch}</span>
                      </div>
                    </div>
        
                    <KassaHeaderActions />
                  </div>
                </header>
        
        <p className="mb-6 px-4 pt-6 text-sm text-gray-500 sm:px-6 sm:pt-8 sm:text-base lg:px-8 lg:pt-12">
          Create a new business location and assign staff to it.
        </p>
 
        {error && <p role="alert" className="mb-4 px-4 text-sm text-red-700 sm:px-6 lg:px-8">{error}</p>}
        <div className="grid grid-cols-1 gap-6 px-4 pb-8 sm:px-6 lg:grid-cols-3 lg:px-8 lg:pb-10">
          <div className="lg:col-span-2 bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
            <h3 className="text-base sm:text-lg font-semibold text-gray-900 mb-1">
              Branch information
            </h3>
            <p className="text-sm text-gray-500 mb-5">
              Enter the details for this location.
            </p>
 
            <div className="space-y-5">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                  Branch name <span className="text-red-500">*</span>
                </label>
                <input
                  value={form.name}
                  onChange={(e) => handleChange("name", e.target.value)}
                  placeholder="e.g. Wuse Branch"
                  className="w-full px-4 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>
 
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1.5">
                    Branch code <span className="text-red-500">*</span>
                  </label>
                  <input
                    value={form.code}
                    onChange={(e) => handleChange("code", e.target.value)}
                    placeholder="e.g. WUSE-01"
                    className="w-full px-4 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1.5">
                    Phone number
                  </label>
                  <input
                    value={form.phone}
                    onChange={(e) => handleChange("phone", e.target.value)}
                    placeholder="e.g. 0803 123 4567"
                    className="w-full px-4 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>
              </div>
 
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                  Branch address <span className="text-red-500">*</span>
                </label>
                <input
                  value={form.address}
                  onChange={(e) => handleChange("address", e.target.value)}
                  placeholder="Street address"
                  className="w-full px-4 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
                />
              </div>
 
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1.5">
                    City <span className="text-red-500">*</span>
                  </label>
                  <input
                    value={form.city}
                    onChange={(e) => handleChange("city", e.target.value)}
                    placeholder="e.g. Abuja"
                    className="w-full px-4 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-1.5">
                    State / region <span className="text-red-500">*</span>
                  </label>
                  <input
                    value={form.state}
                    onChange={(e) => handleChange("state", e.target.value)}
                    list="branch-regions"
                    maxLength={80}
                    placeholder="e.g. Lagos or London, United Kingdom"
                    className="w-full px-4 py-2.5 rounded-lg border border-gray-200 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                  <datalist id="branch-regions">
                    {["FCT","Lagos","Kano","Rivers","Abia","Adamawa","Akwa Ibom","Anambra","Bauchi","Bayelsa","Benue","Borno",
                      "Cross River","Delta","Ebonyi","Edo","Ekiti","Enugu","Gombe","Imo","Jigawa",
                      "Kaduna","Katsina","Kebbi","Kogi","Kwara","Nasarawa","Niger","Ogun","Ondo",
                      "Osun","Oyo","Plateau","Sokoto","Taraba","Yobe","Zamfara",
                      "United Kingdom","England, United Kingdom","Scotland, United Kingdom",
                      "Wales, United Kingdom","Northern Ireland, United Kingdom"].map(region =>
                      <option key={region} value={region}/>)}
                  </datalist>
                  <p className="mt-1 text-xs text-gray-500">For international addresses, include the country in the region. Currency and billing remain in NGN.</p>
                </div>
              </div>
 
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">
                  Branch status
                </label>
                <select
                  value={form.status}
                  onChange={(e) => handleChange("status", e.target.value)}
                  className="w-full px-4 py-2.5 rounded-lg border border-gray-200 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700"
                >
                  <option>Active</option>
                  <option>Inactive</option>
                </select>
              </div>
            </div>
          </div>
 
          <div className="space-y-4">
            <div className="bg-white rounded-xl border border-gray-200 p-4 sm:p-6">
              <h3 className="text-base sm:text-lg font-semibold text-gray-900 mb-1">
                Add branch
              </h3>
              <p className="text-sm text-gray-500 mb-5">
                Review before creating the location.
              </p>
 
              <div className="bg-gray-50 rounded-lg p-4 mb-5">
                <p className="text-sm font-semibold text-gray-900 mb-2">What happens next?</p>
                <ul className="space-y-1 text-sm text-gray-600">
                  <li>• Branch appears in your branch list</li>
                  <li>• You can assign staff to it</li>
                </ul>
              </div>
 
              <div className="border-t border-gray-100 pt-4 mb-5">
                <p className="text-sm font-semibold text-gray-900 mb-1">Branch access</p>
                <p className="text-sm text-gray-500">
                  Staff assigned to this branch can work from this location based on
                  their assigned role and permissions.
                </p>
              </div>

              <button
                onClick={handleSave}
                disabled={saving || !businessId}
                className="w-full flex items-center justify-center gap-2 bg-emerald-800 hover:bg-emerald-900 text-white py-2.5 rounded-lg text-sm font-medium transition-colors mb-3 disabled:opacity-70"
              >
                {saving && <Loader2 size={14} className="animate-spin" />}
                {saving ? "Adding..." : "Add branch"}
              </button>
              <Link
                href="/staff-branches"
                className="block w-full text-center border border-gray-200 py-2.5 rounded-lg text-sm font-medium text-gray-700 hover:bg-gray-50 mb-3"
              >
                Cancel
              </Link>
              <p className="text-xs text-gray-400 text-center">
                Staff can only be assigned to active branches.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}