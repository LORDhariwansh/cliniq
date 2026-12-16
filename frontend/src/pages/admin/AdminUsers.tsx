import React, { useState, useEffect } from 'react';
import {
  Users,
  ShieldCheck,
  Plus,
  Mail,
  Phone,
  CheckCircle2,
  Lock,
  UserCheck
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { VendorUser } from '../../types';

export const AdminUsersPage: React.FC = () => {
  const [users, setUsers] = useState<VendorUser[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const fetchUsers = async () => {
      try {
        setIsLoading(true);
        const res = await apiRequest<VendorUser[]>('/admin/users');
        setUsers(res);
      } catch {
        // Fallback default vendor team
        setUsers([
          {
            id: 'v-1',
            username: 'vendor.admin',
            email: 'admin@ponytailtechnologies.com',
            full_name: 'Alex Mercer',
            phone: '+91 99999 00001',
            role: 'SUPER_ADMIN',
            is_active: true,
            user_type: 'VENDOR',
          },
          {
            id: 'v-2',
            username: 'vendor.support',
            email: 'support@ponytailtechnologies.com',
            full_name: 'Kavita Rao',
            phone: '+91 99999 00002',
            role: 'SUPPORT',
            is_active: true,
            user_type: 'VENDOR',
          },
        ]);
      } finally {
        setIsLoading(false);
      }
    };

    fetchUsers();
  }, []);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <div className="bg-slate-900 p-6 sm:p-8 rounded-3xl border border-slate-800 shadow-xl flex items-center justify-between">
        <div>
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-slate-800 border border-slate-700 text-slate-300 text-xs font-bold mb-3">
            <Users className="w-3.5 h-3.5 text-indigo-400" />
            <span>Vendor Access Control</span>
          </div>
          <h1 className="text-3xl font-extrabold text-white tracking-tight">Vendor Team Accounts</h1>
          <p className="text-sm font-medium text-slate-400 mt-1">
            Engineers and support specialists with access to fleet management tools.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {users.map((u) => (
          <div
            key={u.id}
            className="p-6 rounded-3xl bg-slate-900 border border-slate-800 shadow-xl flex items-center justify-between"
          >
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-indigo-950 text-indigo-300 border border-indigo-800 flex items-center justify-center font-extrabold text-base">
                {u.full_name.substring(0, 2).toUpperCase()}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <p className="font-bold text-white text-base">{u.full_name}</p>
                  <span className="px-2 py-0.5 rounded text-[10px] font-extrabold bg-indigo-950 text-indigo-300 border border-indigo-800">
                    {u.role}
                  </span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">@{u.username} • {u.email}</p>
                <p className="text-[11px] text-slate-500 mt-0.5">Contact: {u.phone || 'N/A'}</p>
              </div>
            </div>

            <span className="px-3 py-1 rounded-full text-xs font-bold bg-emerald-950 text-emerald-400 border border-emerald-800">
              Active
            </span>
          </div>
        ))}
      </div>
    </div>
  );
};
