"use client";

import { useState } from "react";
import { Menu } from "lucide-react";
import KassaSidebar from "@/components/KassaSidebar";
import MyAccountSection from "./my-account";

// Open to every signed-in person: owners and staff each manage their own
// name, phone number and password here.
export default function AccountPage() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  return (
    <div className="min-h-screen bg-gray-50">
      <KassaSidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)}/>
      <main className="min-h-screen lg:ml-[198px]">
        <header className="flex min-h-[80px] items-center gap-3 border-b border-gray-200 bg-white px-4 py-4 sm:px-6 lg:px-8">
          <button type="button" aria-label="Open menu" onClick={() => setSidebarOpen(true)} className="rounded-md p-1.5 text-gray-600 lg:hidden"><Menu size={22}/></button>
          <h1 className="text-xl font-bold text-[#182033]">My account</h1>
        </header>
        <div className="max-w-3xl space-y-5 p-4 sm:p-6 lg:p-8">
          <MyAccountSection/>
        </div>
      </main>
    </div>
  );
}
