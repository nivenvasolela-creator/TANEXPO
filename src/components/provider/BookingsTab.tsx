import React, { useCallback, useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { PageHeader, DemoPaymentsBadge } from './PageHeader';
import { CancelBookingModal } from '../shared/CancelBookingModal';
import { Booking } from '../../types';
import { RecordPaymentModal, OfflinePayment, methodLabel, paidViaLabel } from './RecordPaymentModal';
import { 
  Calendar, 
  User, 
  Phone, 
  Ticket, 
  CheckCircle2, 
  Clock, 
  DollarSign, 
  Truck,
  FileCheck,
  Check,
  Edit2
} from 'lucide-react';

export const BookingsTab: React.FC = () => {
  const { activeProviderId, bookings, setActiveVoucher, updateBookingStatus, formatPrice, paymentsMode, apiFetch, refreshPrivateData } = useApp();
  const [recording, setRecording] = useState<Booking | null>(null);
  const [offline, setOffline] = useState<OfflinePayment[]>([]);

  const loadOffline = useCallback(async () => {
    try {
      const r = await apiFetch('/api/providers/me/offline-payments');
      if (r.ok) setOffline(((await r.json()).offlinePayments || []) as OfflinePayment[]);
    } catch {
      /* offline: keep what we have */
    }
  }, [apiFetch]);
  useEffect(() => {
    void loadOffline();
  }, [loadOffline, bookings.length]);

  const waitingFor = (id: number) => offline.filter((o) => o.bookingId === id && o.status === 'submitted').reduce((a, o) => a + o.amountTZS, 0);
  const withdraw = async (id: string) => {
    const r = await apiFetch(`/api/offline-payments/${id}/withdraw`, { method: 'POST' });
    if (!r.ok) setStatusError(((await r.json().catch(() => ({}))) as any).error || 'Could not withdraw it');
    void loadOffline();
  };

  const [editingBookingId, setEditingBookingId] = useState<number | null>(null);
  const [driverInput, setDriverInput] = useState('');
  const [vehicleInput, setVehicleInput] = useState('');
  const [statusError, setStatusError] = useState('');
  const [cancelling, setCancelling] = useState<Booking | null>(null);

  const providerBookings = bookings.filter((b) => b.providerId === activeProviderId);

  const handleStartEdit = (b: any) => {
    setEditingBookingId(b.id);
    setDriverInput(b.assignedDriver || '');
    setVehicleInput(b.vehicleReg || '');
  };

  const handleSaveLogistics = async (bookingId: number) => {
    setStatusError('');
    const res = await updateBookingStatus(bookingId, 'Upcoming', driverInput, vehicleInput);
    if (!res.ok) {
      setStatusError(res.error || 'Could not update booking logistics');
      return;
    }
    setEditingBookingId(null);
  };

  const handleMarkCompleted = async (bookingId: number) => {
    setStatusError('');
    const res = await updateBookingStatus(bookingId, 'Completed');
    if (!res.ok) {
      setStatusError(res.error || 'Cannot mark this booking completed yet');
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Bookings"
        count={providerBookings.length}
        hint="Confirmed trips, drivers and payouts."
        badge={paymentsMode === 'simulated' ? <DemoPaymentsBadge /> : undefined}
      />

      <CancelBookingModal booking={cancelling} onClose={() => setCancelling(null)} />
      <RecordPaymentModal
        booking={recording}
        waitingTZS={recording ? waitingFor(recording.id) : 0}
        onClose={() => setRecording(null)}
        onSaved={() => {
          void loadOffline();
          void refreshPrivateData();
        }}
      />
      {statusError && (
        <div className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
          <span>{statusError}</span>
          <button
            type="button"
            onClick={() => setStatusError('')}
            className="font-bold underline cursor-pointer shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {providerBookings.length === 0 ? (
        <div className="bg-white dark:bg-[#152019] rounded-3xl border border-[#E8DFC9] dark:border-[#23352A] p-12 text-center max-w-md mx-auto space-y-3 transition-colors">
          <Calendar className="w-12 h-12 text-[#DED5C6] dark:text-[#2A3E31] mx-auto" />
          <h3 className="font-serif text-lg font-bold text-[#284435] dark:text-[#EDF3EF]">No Bookings Yet</h3>
          <p className="text-xs text-[#6B7A72] dark:text-[#8DA195]">
            When you or a traveler accepts a custom quote, confirmed bookings will appear here.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {providerBookings.map((b) => (
            <div
              key={b.id}
              className="bg-white dark:bg-[#152019] rounded-2xl border border-[#E8DFC9] dark:border-[#23352A] p-5 shadow-xs flex flex-col md:flex-row items-start md:items-center justify-between gap-4 hover:border-[#284435] dark:hover:border-emerald-700 transition-all"
            >
              <div className="space-y-2 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] font-bold text-[#D97843] bg-[#FAF7F2] dark:bg-[#101914] border border-[#E8DFC9] dark:border-[#23352A] px-2.5 py-0.5 rounded-md">
                    {b.referenceCode}
                  </span>
                  <span
                    className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                      b.status === 'Upcoming'
                        ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-400 border-amber-200 dark:border-amber-800'
                        : b.status === 'Completed'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                        : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300 border-zinc-300 dark:border-zinc-700'
                    }`}
                  >
                    ● {b.status}
                  </span>
                  {b.status === 'Cancelled' && (b.refundTZS ?? 0) > 0 ? (
                    <span className="text-[10px] font-semibold text-zinc-700 dark:text-zinc-300 bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 rounded border border-zinc-300 dark:border-zinc-700">
                      {b.refundStatus === 'refunded'
                        ? `Refunded ${formatPrice(b.refundTZS || 0, false)}`
                        : `Refund pending ${formatPrice(b.refundTZS || 0, false)}`}
                    </span>
                  ) : b.paymentStatus === 'awaiting_payment' ? (
                    <span className="text-[10px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800">
                      Awaiting payment
                    </span>
                  ) : b.paymentStatus === 'deposit_paid' ? (
                    <span className="text-[10px] font-semibold text-amber-800 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800">
                      {`Deposit paid: ${formatPrice(b.paidTZS || 0, false)}`}
                    </span>
                  ) : (
                    b.paymentMethod && (
                      <span className="text-[10px] text-[#6B7A72] dark:text-[#8DA195] bg-[#FAF7F2] dark:bg-[#101914] px-2 py-0.5 rounded border border-[#E8DFC9] dark:border-[#23352A]">
                        {`Paid via ${paidViaLabel(b.paymentMethod)}`}
                      </span>
                    )
                  )}
                </div>

                <h3 className="font-serif text-base font-bold text-[#284435] dark:text-[#EDF3EF]">
                  {b.listingTitle}
                </h3>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs text-[#4D5E55] dark:text-[#A7B9B0] pt-1">
                  <div className="flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-[#D97843]" />
                    <span>Traveler: <strong className="text-[#284435] dark:text-[#EDF3EF]">{b.touristName}</strong></span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-[#6B7A72] dark:text-[#8DA195]" />
                    <span>{b.touristContact}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-[#284435] dark:text-emerald-400" />
                    <span>Date: <strong className="text-[#284435] dark:text-[#EDF3EF]">{b.date}</strong></span>
                  </div>
                </div>

                {offline
                  .filter((o) => o.bookingId === b.id && (o.status === 'submitted' || o.status === 'rejected'))
                  .map((o) => (
                    <div
                      key={o.id}
                      className={`text-xs rounded-lg px-3 py-2 border flex flex-wrap items-center gap-2 ${
                        o.status === 'submitted'
                          ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200'
                          : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-800 dark:text-red-300'
                      }`}
                    >
                      <span className="flex-1 min-w-0">
                        {o.status === 'submitted'
                          ? `Waiting for TANEXPO to check: ${formatPrice(o.amountTZS, false)} (${methodLabel(o.method)})`
                          : `Not accepted: ${formatPrice(o.amountTZS, false)} (${methodLabel(o.method)}). ${o.reviewNote || ''}`}
                      </span>
                      {o.status === 'submitted' && (
                        <button type="button" onClick={() => void withdraw(o.id)} className="font-semibold underline cursor-pointer">
                          Withdraw
                        </button>
                      )}
                    </div>
                  ))}

                {/* Logistics Allocation (Driver & Vehicle) */}
                <div className="pt-2 border-t border-[#F0EBE0] dark:border-[#23352A] flex flex-wrap items-center gap-4 text-xs text-[#6B7A72] dark:text-[#8DA195]">
                  {editingBookingId === b.id ? (
                    <div className="flex flex-wrap items-center gap-2 w-full pt-1">
                      <input
                        type="text"
                        value={driverInput}
                        onChange={(e) => setDriverInput(e.target.value)}
                        placeholder="Assigned Guide / Driver"
                        className="px-2.5 py-1 text-xs rounded-lg border border-[#DED5C6] dark:border-[#2A3E31] bg-[#FAF7F2] dark:bg-[#101914] text-[#1F2A24] dark:text-[#EDF3EF] focus:outline-hidden"
                      />
                      <input
                        type="text"
                        value={vehicleInput}
                        onChange={(e) => setVehicleInput(e.target.value)}
                        placeholder="Vehicle Reg (e.g. T 428 DZA Land Cruiser)"
                        className="px-2.5 py-1 text-xs rounded-lg border border-[#DED5C6] dark:border-[#2A3E31] bg-[#FAF7F2] dark:bg-[#101914] text-[#1F2A24] dark:text-[#EDF3EF] focus:outline-hidden"
                      />
                      <button
                        onClick={() => handleSaveLogistics(b.id)}
                        className="px-3 py-1 bg-[#284435] hover:bg-[#1E332A] dark:bg-emerald-700 dark:hover:bg-emerald-600 text-white rounded-lg text-xs font-semibold cursor-pointer"
                      >
                        Save
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-1.5">
                        <Truck className="w-3.5 h-3.5 text-[#284435] dark:text-emerald-400" />
                        <span>Guide/Driver: <strong className="text-[#284435] dark:text-[#EDF3EF]">{b.assignedDriver || 'Unassigned'}</strong></span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span>Vehicle: <strong className="text-[#284435] dark:text-[#EDF3EF]">{b.vehicleReg || 'Standard 4x4 Safari Cruiser'}</strong></span>
                      </div>
                      <button
                        onClick={() => handleStartEdit(b)}
                        className="text-[11px] font-semibold text-[#D97843] hover:underline flex items-center gap-1 cursor-pointer"
                      >
                        <Edit2 className="w-3 h-3" />
                        <span>Edit Logistics</span>
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Financial Breakdown & Actions */}
              <div className="w-full md:w-auto bg-[#FAF7F2] dark:bg-[#101914] p-4 rounded-xl border border-[#E8DFC9] dark:border-[#23352A] flex flex-row md:flex-col justify-between items-center md:items-end gap-3 shrink-0">
                <div className="text-left md:text-right">
                  <span className="text-[10px] text-[#6B7A72] dark:text-[#8DA195] block">You receive</span>
                  <span className="font-bold text-sm text-emerald-800 dark:text-emerald-400">
                    {formatPrice(b.netPayoutTZS, false)}
                  </span>
                  <span className="text-[10px] text-[#8A9790] dark:text-[#6B7A72] block">
                    Gross: {formatPrice(b.amountTZS, false)}
                  </span>
                  {typeof b.commissionRate === 'number' && (
                    <span className="text-[10px] text-[#8A9790] dark:text-[#6B7A72] block">
                      {`TANEXPO fee ${Math.round(b.commissionRate * 100)}%`}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-end gap-2">
                  {b.status !== 'Cancelled' && (b.paidTZS || 0) + waitingFor(b.id) < b.amountTZS && (
                    <button
                      onClick={() => setRecording(b)}
                      className="px-3 py-1.5 rounded-lg border border-[#284435] dark:border-emerald-600 text-[#284435] dark:text-emerald-300 text-xs font-semibold cursor-pointer"
                    >
                      Record a payment
                    </button>
                  )}
                  {b.status === 'Upcoming' && (
                    <button
                      onClick={() => setCancelling(b)}
                      className="px-3 py-1.5 rounded-lg text-red-700 dark:text-red-400 text-xs font-semibold cursor-pointer"
                    >
                      Cancel
                    </button>
                  )}
                  {b.status === 'Upcoming' && (
                    <button
                      onClick={() => handleMarkCompleted(b.id)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 dark:bg-emerald-600 dark:hover:bg-emerald-700 text-white text-xs font-semibold flex items-center gap-1 transition-colors cursor-pointer shadow-2xs"
                      title="Mark as successfully completed after trip returns"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Complete Trip</span>
                    </button>
                  )}

                  <button
                    onClick={() => setActiveVoucher(b)}
                    className="px-3 py-1.5 rounded-lg bg-[#284435] hover:bg-[#1E332A] dark:bg-[#1F3A2C] dark:hover:bg-[#284B38] text-white text-xs font-semibold flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                  >
                    <Ticket className="w-3.5 h-3.5 text-[#E8B94A]" />
                    <span>Voucher</span>
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
