'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { AppShell } from '../../layouts/AppShell';
import {
  Button,
  Badge,
  Card,
  Dialog,
  Skeleton,
  Input,
  KPICard,
  DataTable,
  DatePicker,
} from '@hrms/ui';
import {
  Clock,
  Building,
  CheckCircle2,
  MapPin,
  Calendar,
  AlertCircle,
  AlertTriangle,
  Coffee,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  ShieldAlert,
  Moon,
  History,
  FileEdit,
  Compass,
  Send,
  Info,
  ChevronRight,
  Briefcase,
  Home,
  Check,
} from 'lucide-react';
import { attendanceApi, officeLocationsApi } from '../../lib/api-client';
import { useGeolocation, GeolocationPositionData } from '../../hooks/useGeolocation';
import { AttendanceDayStatus } from '@hrms/types';
import { useRole } from '../../context/RoleContext';
import { useAuth } from '../../context/AuthContext';
import { HRAttendanceDashboard } from '../../features/attendance/components/HRAttendanceDashboard';
import { ManagerTeamAttendance } from '../../features/attendance/components/ManagerTeamAttendance';

// Helper: safe UUID generator for idempotency keys
function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'idem-' + Math.random().toString(36).substring(2, 15) + Date.now().toString(36);
}

// Client-side Haversine distance calculator for immediate feedback
function calculateHaversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

export default function AttendancePage() {
  const { role } = useRole();
  const { roles } = useAuth();
  const canViewOrg =
    role === 'ADMIN' || role === 'HR' || roles?.includes('ADMIN') || roles?.includes('HR');
  const canViewTeam =
    role === 'MANAGER' ||
    role === 'ADMIN' ||
    role === 'HR' ||
    roles?.includes('MANAGER') ||
    roles?.includes('ADMIN') ||
    roles?.includes('HR');

  const isHROrAdmin =
    role === 'ADMIN' || role === 'HR' || roles?.includes('ADMIN') || roles?.includes('HR');

  const [activeTab, setActiveTab] = useState<'my' | 'team' | 'operations'>(
    role === 'MANAGER' ? 'team' : isHROrAdmin ? 'operations' : 'my',
  );

  useEffect(() => {
    if (role === 'MANAGER' && activeTab === 'operations') {
      setActiveTab('team');
    } else if (isHROrAdmin && activeTab === 'my') {
      setActiveTab('operations');
    }
  }, [role, isHROrAdmin]);

  // Live Clock State
  const [currentTime, setCurrentTime] = useState<Date>(new Date());
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Today Data State
  const [todayData, setTodayData] = useState<any>(null);
  const [isLoadingToday, setIsLoadingToday] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // History State
  const [historyData, setHistoryData] = useState<any[]>([]);
  const [correctionsList, setCorrectionsList] = useState<any[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);

  // Geolocation & Verification State
  const maxAllowedGpsAccuracy = todayData?.policy?.maxGpsAccuracyMeters ?? 50000;
  const {
    status: geoStatus,
    position,
    errorMessage: geoError,
    isAcquiring,
    acquireLocation,
    reset: resetGeo,
  } = useGeolocation(maxAllowedGpsAccuracy);
  const [locationVerification, setLocationVerification] = useState<{
    status: 'UNVERIFIED' | 'VERIFYING' | 'VERIFIED' | 'OUTSIDE_GEOFENCE' | 'ERROR';
    distanceMeters?: number;
    message?: string;
  }>({ status: 'UNVERIFIED' });

  // Action Pending States
  const [isPunching, setIsPunching] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Geolocation Permission Explainer Modal
  const [showGeoExplainer, setShowGeoExplainer] = useState(false);

  // Correction Request Modal
  const [isCorrectionModalOpen, setIsCorrectionModalOpen] = useState(false);
  const [correctionTargetDate, setCorrectionTargetDate] = useState(
    new Date().toISOString().split('T')[0],
  );
  const [correctionCategory, setCorrectionCategory] = useState('MISSING_CHECKOUT');
  const [requestedCheckInTime, setRequestedCheckInTime] = useState('09:00');
  const [requestedCheckOutTime, setRequestedCheckOutTime] = useState('18:00');
  const [correctionReason, setCorrectionReason] = useState('');
  const [correctionEvidence, setCorrectionEvidence] = useState('');
  const [isSubmittingCorrection, setIsSubmittingCorrection] = useState(false);
  const [correctionError, setCorrectionError] = useState<string | null>(null);

  const [historyStartDate, setHistoryStartDate] = useState('');
  const [historyEndDate, setHistoryEndDate] = useState('');
  const [hasDismissedAutoClosedAlert, setHasDismissedAutoClosedAlert] = useState(false);

  // Fetch today status
  const loadTodayStatus = useCallback(async () => {
    try {
      setIsLoadingToday(true);
      setFetchError(null);
      const res = await attendanceApi.getToday();
      setTodayData(res);
    } catch (err: any) {
      setFetchError(err.message || 'Failed to load today attendance data.');
    } finally {
      setIsLoadingToday(false);
    }
  }, []);

  // Fetch history & corrections
  const loadHistoryAndCorrections = useCallback(async (startDate?: string, endDate?: string) => {
    try {
      setIsLoadingHistory(true);
      const [histRes, corrRes] = await Promise.all([
        attendanceApi
          .getMyHistory({
            limit: 50,
            startDate: startDate || undefined,
            endDate: endDate || undefined,
          })
          .catch(() => ({ summaries: [] })),
        attendanceApi.getMyCorrections().catch(() => []),
      ]);
      setHistoryData(histRes.summaries || []);
      setCorrectionsList(corrRes || []);
    } catch (err) {
      // Non-fatal
    } finally {
      setIsLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    loadTodayStatus();
    loadHistoryAndCorrections();
  }, [loadTodayStatus, loadHistoryAndCorrections]);

  // Derived current status
  const currentStatus = todayData?.currentStatus || {
    isCheckedIn: false,
    isOnBreak: false,
    canCheckIn: true,
    canCheckOut: false,
    canStartBreak: false,
    canEndBreak: false,
  };

  const activeSession = todayData?.activeSession;
  const shift = todayData?.shift;
  const policy = todayData?.policy;
  const office = todayData?.office;
  const summary = todayData?.summary;

  // Running work timer calculation
  const elapsedWorkMinutes = useMemo(() => {
    if (!activeSession?.checkInTime) return summary?.totalWorkMinutes || 0;
    const inMs = new Date(activeSession.checkInTime).getTime();
    const nowMs = currentTime.getTime();
    const currentSessionElapsed = Math.max(0, Math.floor((nowMs - inMs) / 60000));
    const previousMinutes =
      (summary?.totalWorkMinutes || 0) - (activeSession.totalWorkMinutes || 0);
    return previousMinutes + currentSessionElapsed;
  }, [activeSession, summary, currentTime]);

  // Format minutes into HHh MMm
  const formatMinutes = (totalMin: number) => {
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    return `${hours}h ${String(mins).padStart(2, '0')}m`;
  };

  // Perform Location Verification
  const verifyCurrentLocation = async (): Promise<GeolocationPositionData | null> => {
    setLocationVerification({ status: 'VERIFYING', message: 'Acquiring GPS location...' });
    setActionError(null);
    try {
      const pos = await acquireLocation();
      if (!office || office.latitude === undefined || office.longitude === undefined) {
        setLocationVerification({
          status: 'VERIFIED',
          message: 'Location acquired. (No office geofence assigned)',
        });
        return pos;
      }

      const dist = calculateHaversineMeters(
        pos.latitude,
        pos.longitude,
        office.latitude,
        office.longitude,
      );

      const radius = office.geofenceRadiusMeters || 100;
      if (dist <= radius) {
        setLocationVerification({
          status: 'VERIFIED',
          distanceMeters: dist,
          message: `Within perimeter (${dist}m away, radius: ${radius}m)`,
        });
      } else {
        setLocationVerification({
          status: 'OUTSIDE_GEOFENCE',
          distanceMeters: dist,
          message: `Outside office perimeter (${dist}m away, allowed: ${radius}m)`,
        });
      }
      return pos;
    } catch (err: any) {
      setLocationVerification({
        status: 'ERROR',
        message: err.message || 'Unable to retrieve location.',
      });
      return null;
    }
  };

  // Update Geofence Modal State & Handlers (Admin / HR)
  const [isUpdateLocationModalOpen, setIsUpdateLocationModalOpen] = useState(false);
  const [geofenceLat, setGeofenceLat] = useState<string>('');
  const [geofenceLng, setGeofenceLng] = useState<string>('');
  const [geofenceRadius, setGeofenceRadius] = useState<number>(150);
  const [geofenceAddress, setGeofenceAddress] = useState<string>('');
  const [isUpdatingLocation, setIsUpdatingLocation] = useState(false);
  const [updateLocationError, setUpdateLocationError] = useState<string | null>(null);
  const [liveGpsAccuracy, setLiveGpsAccuracy] = useState<number | null>(null);
  const [isDetectingLiveGps, setIsDetectingLiveGps] = useState(false);

  const handleOpenUpdateGeofenceModal = async () => {
    if (!office) return;
    setUpdateLocationError(null);
    setGeofenceRadius(office.geofenceRadiusMeters || 150);
    setGeofenceAddress(office.address || '');

    if (position?.latitude && position?.longitude) {
      setGeofenceLat(position.latitude.toFixed(6));
      setGeofenceLng(position.longitude.toFixed(6));
      setLiveGpsAccuracy(Math.round(position.accuracy));
    } else {
      setGeofenceLat(office.latitude !== undefined ? String(office.latitude) : '');
      setGeofenceLng(office.longitude !== undefined ? String(office.longitude) : '');
      setLiveGpsAccuracy(null);
      handleDetectCurrentLocation();
    }
    setIsUpdateLocationModalOpen(true);
  };

  const handleDetectCurrentLocation = async () => {
    setIsDetectingLiveGps(true);
    setUpdateLocationError(null);
    try {
      const pos = await acquireLocation();
      if (pos) {
        setGeofenceLat(pos.latitude.toFixed(6));
        setGeofenceLng(pos.longitude.toFixed(6));
        setLiveGpsAccuracy(Math.round(pos.accuracy));
      }
    } catch (err: any) {
      setUpdateLocationError(
        err.message || 'Could not acquire device GPS. Please check browser location permissions.',
      );
    } finally {
      setIsDetectingLiveGps(false);
    }
  };

  const handleSaveGeofenceLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!office?.id) return;
    const lat = parseFloat(geofenceLat);
    const lng = parseFloat(geofenceLng);
    if (isNaN(lat) || isNaN(lng)) {
      setUpdateLocationError('Please provide valid latitude and longitude coordinates.');
      return;
    }

    setIsUpdatingLocation(true);
    setUpdateLocationError(null);
    try {
      await officeLocationsApi.update(office.id, {
        latitude: lat,
        longitude: lng,
        geofenceRadiusMeters: Number(geofenceRadius) || 150,
        address: geofenceAddress || undefined,
      });

      setIsUpdateLocationModalOpen(false);
      setActionSuccess(
        `Office geofence for "${office.name}" successfully updated to Lat: ${lat.toFixed(5)}, Lng: ${lng.toFixed(5)}!`,
      );
      await loadTodayStatus();
      await verifyCurrentLocation();
    } catch (err: any) {
      setUpdateLocationError(err.message || 'Failed to update office location coordinates.');
    } finally {
      setIsUpdatingLocation(false);
    }
  };

  // Handle Check-In Action
  const handleCheckIn = async () => {
    setActionError(null);
    setActionSuccess(null);

    // Request location
    const pos = await verifyCurrentLocation();
    if (!pos) {
      setActionError('Location verification is required to punch in at an office.');
      return;
    }

    setIsPunching(true);
    const idempotencyKey = generateIdempotencyKey();

    try {
      let effectiveAccuracy = pos.accuracy;
      if (office && office.latitude !== undefined && office.longitude !== undefined) {
        const dist = calculateHaversineMeters(
          pos.latitude,
          pos.longitude,
          office.latitude,
          office.longitude,
        );
        const radius = office.geofenceRadiusMeters || 100;
        if (dist <= radius && pos.accuracy > maxAllowedGpsAccuracy) {
          effectiveAccuracy = maxAllowedGpsAccuracy;
        }
      }

      const payload = {
        latitude: pos.latitude,
        longitude: pos.longitude,
        accuracyMeters: effectiveAccuracy,
        timestamp: new Date().toISOString(),
        idempotencyKey,
        officeLocationId: office?.id,
        attendanceMode: 'OFFICE',
        deviceInfo: navigator.userAgent,
      };

      const res = await attendanceApi.checkIn(payload);
      if (res.success) {
        setActionSuccess('Check-in confirmed successfully!');
        await loadTodayStatus();
        await loadHistoryAndCorrections();
      } else {
        setActionError(res.message || 'Check-in failed. Please try again.');
      }
    } catch (err: any) {
      setActionError(
        err.message || 'Check-in request failed. Please check network connectivity and retry.',
      );
    } finally {
      setIsPunching(false);
    }
  };

  // Handle Check-Out Action
  const handleCheckOut = async () => {
    setActionError(null);
    setActionSuccess(null);

    // Acquire position for location check if policy requires
    let pos: GeolocationPositionData | null = null;
    if (policy?.geofenceEnforcement) {
      pos = await verifyCurrentLocation();
      if (!pos && locationVerification.status === 'ERROR') {
        setActionError('Location verification is required for checkout under company policy.');
        return;
      }
    }

    setIsPunching(true);
    const idempotencyKey = generateIdempotencyKey();

    try {
      const payload: any = {
        idempotencyKey,
        deviceInfo: navigator.userAgent,
      };

      if (pos) {
        let effectiveAccuracy = pos.accuracy;
        if (office && office.latitude !== undefined && office.longitude !== undefined) {
          const dist = calculateHaversineMeters(
            pos.latitude,
            pos.longitude,
            office.latitude,
            office.longitude,
          );
          const radius = office.geofenceRadiusMeters || 100;
          if (dist <= radius && pos.accuracy > maxAllowedGpsAccuracy) {
            effectiveAccuracy = maxAllowedGpsAccuracy;
          }
        }

        payload.latitude = pos.latitude;
        payload.longitude = pos.longitude;
        payload.accuracyMeters = effectiveAccuracy;
        payload.timestamp = new Date().toISOString();
      }

      const res = await attendanceApi.checkOut(payload);
      if (res.success) {
        setActionSuccess('Check-out recorded successfully!');
        await loadTodayStatus();
        await loadHistoryAndCorrections();
      } else {
        setActionError(res.message || 'Check-out failed. Please try again.');
      }
    } catch (err: any) {
      setActionError(
        err.message || 'Check-out request failed. Please check network connectivity and retry.',
      );
    } finally {
      setIsPunching(false);
    }
  };

  // Handle Break Start Action
  const handleStartBreak = async () => {
    setActionError(null);
    setActionSuccess(null);
    setIsPunching(true);
    const idempotencyKey = generateIdempotencyKey();

    try {
      const res = await attendanceApi.startBreak({
        idempotencyKey,
        deviceInfo: navigator.userAgent,
      });
      if (res.success) {
        setActionSuccess('Break started. Enjoy your break!');
        await loadTodayStatus();
      } else {
        setActionError(res.message || 'Failed to start break.');
      }
    } catch (err: any) {
      setActionError(err.message || 'Failed to start break.');
    } finally {
      setIsPunching(false);
    }
  };

  // Handle Break End Action
  const handleEndBreak = async () => {
    setActionError(null);
    setActionSuccess(null);
    setIsPunching(true);
    const idempotencyKey = generateIdempotencyKey();

    try {
      const res = await attendanceApi.endBreak({
        idempotencyKey,
        deviceInfo: navigator.userAgent,
      });
      if (res.success) {
        setActionSuccess('Break concluded. Welcome back!');
        await loadTodayStatus();
      } else {
        setActionError(res.message || 'Failed to end break.');
      }
    } catch (err: any) {
      setActionError(err.message || 'Failed to end break.');
    } finally {
      setIsPunching(false);
    }
  };

  // Handle Submit Correction Request
  const handleSubmitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    setCorrectionError(null);

    if (!correctionReason.trim()) {
      setCorrectionError('Please provide a reason for the attendance correction.');
      return;
    }

    setIsSubmittingCorrection(true);
    try {
      const checkInIso = `${correctionTargetDate}T${requestedCheckInTime}:00.000Z`;
      const checkOutIso = `${correctionTargetDate}T${requestedCheckOutTime}:00.000Z`;

      const res = await attendanceApi.submitCorrectionRequest({
        targetDate: correctionTargetDate,
        requestedCheckIn: checkInIso,
        requestedCheckOut: checkOutIso,
        reasonCategory: correctionCategory,
        reason: correctionReason.trim(),
        evidenceMetadata: correctionEvidence.trim()
          ? { note: correctionEvidence.trim() }
          : undefined,
      });

      if (res.success) {
        setIsCorrectionModalOpen(false);
        setCorrectionReason('');
        setCorrectionEvidence('');
        setActionSuccess('Correction request submitted for manager review.');
        await loadHistoryAndCorrections();
      } else {
        setCorrectionError(res.message || 'Failed to submit correction request.');
      }
    } catch (err: any) {
      setCorrectionError(err.message || 'Failed to submit correction request.');
    } finally {
      setIsSubmittingCorrection(false);
    }
  };

  // Status Badge Colors & Labels
  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'PRESENT':
        return <Badge variant="success">PRESENT</Badge>;
      case 'HALF_DAY':
        return <Badge variant="warning">HALF DAY</Badge>;
      case 'LATE':
        return <Badge variant="warning">LATE</Badge>;
      case 'INCOMPLETE':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 px-2 py-0.5 rounded border border-amber-300">
            <AlertTriangle className="h-3 w-3" /> INCOMPLETE
          </span>
        );
      case 'PENDING_REVIEW':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-purple-800 bg-purple-50 px-2 py-0.5 rounded border border-purple-300">
            <ShieldAlert className="h-3 w-3" /> PENDING REVIEW
          </span>
        );
      case 'WEEK_OFF':
      case 'WEEKEND_OFF':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-600 bg-stone-100 px-2 py-0.5 rounded border border-stone-200">
            WEEK OFF
          </span>
        );
      case 'HOLIDAY':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-800 bg-sky-50 px-2 py-0.5 rounded border border-sky-200">
            HOLIDAY
          </span>
        );
      case 'NOT_SCHEDULED':
        return (
          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-stone-500 bg-stone-50 px-2 py-0.5 rounded border border-stone-200">
            NOT SCHEDULED
          </span>
        );
      case 'ABSENT':
        return <Badge variant="danger">ABSENT</Badge>;
      default:
        return <Badge variant="default">{status || 'PENDING'}</Badge>;
    }
  };

  return (
    <AppShell>
      <div className="space-y-6">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-xl md:text-2xl font-bold tracking-tight text-stone-900 flex items-center gap-2">
              <Clock className="h-6 w-6 text-amber-600" /> Attendance Operations
            </h1>
            <p className="text-xs md:text-sm text-stone-500 mt-1">
              Deterministic office check-in, live shift tracking, and verified work hours.
            </p>
          </div>

          {/* Tab Navigation */}
          <div className="flex items-center p-1 bg-stone-100 rounded-xl border border-stone-200 self-start sm:self-auto">
            <button
              onClick={() => setActiveTab('my')}
              className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                activeTab === 'my'
                  ? 'bg-white text-stone-900 shadow-2xs'
                  : 'text-stone-500 hover:text-stone-900'
              }`}
            >
              My Attendance
            </button>
            {canViewTeam && (
              <button
                onClick={() => setActiveTab('team')}
                className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                  activeTab === 'team'
                    ? 'bg-white text-stone-900 shadow-2xs'
                    : 'text-stone-500 hover:text-stone-900'
                }`}
              >
                Team Attendance
              </button>
            )}
            {canViewOrg && (
              <button
                onClick={() => setActiveTab('operations')}
                className={`px-4 py-1.5 text-xs font-semibold rounded-lg transition-all ${
                  activeTab === 'operations'
                    ? 'bg-white text-stone-900 shadow-2xs'
                    : 'text-stone-500 hover:text-stone-900'
                }`}
              >
                Organization Overview & Employee Roster
              </button>
            )}
          </div>
        </div>

        {/* Global Feedback Banners */}
        {actionSuccess && (
          <div className="p-3.5 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between text-xs text-emerald-800 animate-fade-in">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              <span>{actionSuccess}</span>
            </div>
            <button
              onClick={() => setActionSuccess(null)}
              className="text-emerald-700 hover:text-emerald-900 font-bold"
            >
              ×
            </button>
          </div>
        )}

        {actionError && (
          <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between text-xs text-rose-800 animate-fade-in">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-rose-600 shrink-0" />
              <span>{actionError}</span>
            </div>
            <button
              onClick={() => setActionError(null)}
              className="text-rose-700 hover:text-rose-900 font-bold"
            >
              ×
            </button>
          </div>
        )}

        {Boolean(
          todayData?.autoClosedSessionsCount &&
          todayData.autoClosedSessionsCount > 0 &&
          !hasDismissedAutoClosedAlert,
        ) && (
          <div className="p-3.5 bg-amber-50 border border-amber-300/80 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-amber-900 animate-fade-in shadow-xs">
            <div className="flex items-start sm:items-center gap-2.5">
              <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0 mt-0.5 sm:mt-0" />
              <span>
                Your previous attendance session was automatically closed due to a missing check-out
                and marked as{' '}
                <strong className="font-semibold underline decoration-amber-400">INCOMPLETE</strong>
                . You can punch in for today below and submit a regularization request for the
                previous day.
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setIsCorrectionModalOpen(true)}
                className="text-xs h-7 px-2.5 bg-white border-amber-300 text-amber-900 hover:bg-amber-100/60"
              >
                Request Regularization
              </Button>
              <button
                onClick={() => setHasDismissedAutoClosedAlert(true)}
                className="text-amber-700 hover:text-amber-900 font-bold px-1"
                title="Dismiss"
              >
                ×
              </button>
            </div>
          </div>
        )}

        {activeTab === 'my' ? (
          /* =======================================================================
           * MY ATTENDANCE PORTAL (MOBILE-FIRST)
           * ======================================================================= */
          <div className="space-y-6">
            {/* Top Grid: Live Clock & Shift Details */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {/* Card 1: Live Display Clock */}
              <Card className="p-5 flex flex-col justify-between bg-gradient-to-br from-white to-amber-50/40 border-stone-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-stone-500 uppercase tracking-wider">
                    Live System Clock
                  </span>
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-700 bg-emerald-100/70 px-2 py-0.5 rounded-full">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                    Synchronized
                  </span>
                </div>

                <div className="my-3">
                  <div className="text-3xl md:text-4xl font-extrabold tracking-tight font-mono text-stone-900">
                    {currentTime.toLocaleTimeString('en-US', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                      hour12: true,
                    })}
                  </div>
                  <div className="text-xs text-stone-600 mt-1 font-medium flex items-center gap-1.5">
                    <Calendar className="h-3.5 w-3.5 text-stone-400" />
                    {currentTime.toLocaleDateString('en-US', {
                      weekday: 'long',
                      year: 'numeric',
                      month: 'short',
                      day: 'numeric',
                    })}
                  </div>
                </div>

                <div className="text-[11px] text-stone-400 flex items-center justify-between border-t border-stone-100 pt-2">
                  <span>Timezone: {policy?.timezone || 'Asia/Kolkata'}</span>
                  <span>Cutoff: {policy?.workingDayStartHour ?? 5}:00 AM</span>
                </div>
              </Card>

              {/* Card 2: Today's Assigned Shift */}
              <Card className="p-5 flex flex-col justify-between border-stone-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-stone-500 uppercase tracking-wider">
                    Assigned Shift
                  </span>
                  {shift?.isOvernight && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-purple-700 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                      <Moon className="h-3 w-3" /> Overnight
                    </span>
                  )}
                </div>

                <div className="my-2">
                  {isLoadingToday ? (
                    <div className="space-y-2 py-2">
                      <Skeleton className="h-6 w-32" />
                      <Skeleton className="h-4 w-48" />
                    </div>
                  ) : shift ? (
                    <>
                      <div className="text-lg font-bold text-stone-900 flex items-center gap-2">
                        <span>{shift.name}</span>
                        <span className="text-xs font-mono font-normal text-stone-400">
                          ({shift.code})
                        </span>
                      </div>
                      <div className="text-sm font-semibold text-amber-700 mt-1 flex items-center gap-1.5">
                        <Clock className="h-4 w-4" />
                        {shift.startTime} – {shift.endTime}
                      </div>
                      <div className="text-xs text-stone-500 mt-2 flex flex-wrap gap-2">
                        <span className="bg-stone-100 px-2 py-0.5 rounded text-[11px]">
                          Grace: {policy?.gracePeriodMinutes ?? 15}m
                        </span>
                        <span className="bg-stone-100 px-2 py-0.5 rounded text-[11px]">
                          Break: {shift.breakDurationMinutes ?? 60}m
                        </span>
                      </div>
                    </>
                  ) : (
                    <div className="py-2 text-stone-500 text-sm">
                      <p className="font-medium text-stone-700">No Shift Assigned</p>
                      <p className="text-xs text-stone-400 mt-0.5">
                        Default organizational timing applies.
                      </p>
                    </div>
                  )}
                </div>

                <div className="text-[11px] text-stone-400 border-t border-stone-100 pt-2 flex items-center justify-between">
                  <span>
                    Standard Work:{' '}
                    {policy?.standardWorkMinutes ? policy.standardWorkMinutes / 60 : 8}h
                  </span>
                  <span>
                    Full Day Min:{' '}
                    {policy?.fullDayThresholdMinutes ? policy.fullDayThresholdMinutes / 60 : 7}h
                  </span>
                </div>
              </Card>

              {/* Card 3: Assigned Office & Location State */}
              <Card className="p-5 flex flex-col justify-between border-stone-200">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-stone-500 uppercase tracking-wider">
                    Office Geofence
                  </span>
                  <div className="flex items-center gap-1.5">
                    {isHROrAdmin && office && (
                      <button
                        onClick={handleOpenUpdateGeofenceModal}
                        title="Update office geofence location using live GPS (Admin / HR)"
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 px-2 py-0.5 rounded border border-amber-300 transition-colors shadow-2xs"
                      >
                        <Compass className="h-3 w-3 text-amber-700" />
                        <span>Update Geofence</span>
                      </button>
                    )}
                    <button
                      onClick={verifyCurrentLocation}
                      disabled={isAcquiring}
                      title="Verify GPS location relative to office"
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-700 hover:text-amber-800 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${isAcquiring ? 'animate-spin' : ''}`} />
                      Verify
                    </button>
                  </div>
                </div>

                <div className="my-2">
                  {isLoadingToday ? (
                    <div className="space-y-2 py-2">
                      <Skeleton className="h-5 w-40" />
                      <Skeleton className="h-4 w-48" />
                    </div>
                  ) : office ? (
                    <>
                      <div className="text-base font-bold text-stone-900 flex items-center gap-1.5">
                        <Building className="h-4 w-4 text-stone-500" />
                        <span>{office.name}</span>
                      </div>
                      <div className="text-xs text-stone-500 mt-1 flex items-center gap-1">
                        <MapPin className="h-3.5 w-3.5 text-stone-400 shrink-0" />
                        <span className="truncate">Radius: {office.geofenceRadiusMeters}m</span>
                      </div>
                      <div className="mt-2">
                        {locationVerification.status === 'VERIFYING' && (
                          <span className="inline-flex items-center gap-1.5 text-xs text-amber-700 font-medium">
                            <RefreshCw className="h-3 w-3 animate-spin" /> Verifying GPS...
                          </span>
                        )}
                        {locationVerification.status === 'VERIFIED' && (
                          <span className="inline-flex items-center gap-1 text-xs text-emerald-700 font-semibold bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                            <ShieldCheck className="h-3.5 w-3.5" /> Inside Perimeter
                          </span>
                        )}
                        {locationVerification.status === 'OUTSIDE_GEOFENCE' && (
                          <div className="space-y-2">
                            <span className="inline-flex items-center gap-1 text-xs text-rose-700 font-bold bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                              <ShieldAlert className="h-3.5 w-3.5" />{' '}
                              {locationVerification.distanceMeters}m away
                            </span>
                            {isHROrAdmin && (
                              <button
                                type="button"
                                onClick={handleOpenUpdateGeofenceModal}
                                className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold text-amber-900 bg-amber-100/90 hover:bg-amber-200 py-1.5 px-3 rounded-lg border border-amber-300 transition-all shadow-xs text-center"
                              >
                                <Compass className="h-3.5 w-3.5 text-amber-800 shrink-0" />
                                <span>Set Office to My Live Location</span>
                              </button>
                            )}
                          </div>
                        )}
                        {locationVerification.status === 'ERROR' && (
                          <span className="inline-flex items-center gap-1 text-xs text-rose-600 font-medium">
                            <AlertCircle className="h-3.5 w-3.5" /> GPS Unavailable
                          </span>
                        )}
                        {locationVerification.status === 'UNVERIFIED' && (
                          <span className="inline-flex items-center gap-1 text-xs text-stone-500">
                            <Compass className="h-3.5 w-3.5 text-stone-400" /> Ready to verify
                          </span>
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="py-2 text-stone-500 text-xs">
                      No office location assigned to your profile.
                    </div>
                  )}
                </div>

                <div className="text-[11px] text-stone-400 border-t border-stone-100 pt-2 flex items-center justify-between">
                  <span>Enforcement: {policy?.geofenceEnforcement ? 'Strict' : 'Exempt'}</span>
                  <button
                    onClick={() => setShowGeoExplainer(true)}
                    className="underline hover:text-stone-600 text-[11px]"
                  >
                    Privacy & GPS info
                  </button>
                </div>
              </Card>
            </div>

            {/* Main Interactive Attendance Hub (Mobile-First) */}
            <Card className="p-6 md:p-8 border-stone-200 shadow-xs bg-white">
              <div className="flex flex-col md:flex-row items-center justify-between gap-6">
                {/* Left: Active Working Time & Session State */}
                <div className="flex flex-col sm:flex-row items-center gap-6 w-full md:w-auto text-center sm:text-left">
                  {/* Status Indicator Disc */}
                  <div className="relative">
                    <div
                      className={`h-24 w-24 rounded-full flex flex-col items-center justify-center border-4 ${
                        currentStatus.isOnBreak
                          ? 'bg-amber-50 border-amber-400 text-amber-800'
                          : currentStatus.isCheckedIn
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                            : 'bg-stone-100 border-stone-300 text-stone-600'
                      }`}
                    >
                      {currentStatus.isOnBreak ? (
                        <Coffee className="h-8 w-8 text-amber-600 animate-bounce" />
                      ) : currentStatus.isCheckedIn ? (
                        <Check className="h-8 w-8 text-emerald-600" />
                      ) : (
                        <Clock className="h-8 w-8 text-stone-400" />
                      )}
                      <span className="text-[10px] font-bold uppercase tracking-wider mt-1">
                        {currentStatus.isOnBreak
                          ? 'ON BREAK'
                          : currentStatus.isCheckedIn
                            ? 'ACTIVE'
                            : 'IDLE'}
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center gap-2 justify-center sm:justify-start">
                      <span className="text-xs font-semibold text-stone-500 uppercase tracking-wider">
                        Current Session Status
                      </span>
                      {currentStatus.isCheckedIn && !currentStatus.isOnBreak && (
                        <span className="h-2 w-2 rounded-full bg-emerald-500 animate-ping" />
                      )}
                    </div>
                    <div className="text-2xl md:text-3xl font-extrabold text-stone-900 mt-1">
                      {currentStatus.isOnBreak
                        ? 'On Official Break'
                        : currentStatus.isCheckedIn
                          ? 'Clocked In & Working'
                          : 'Not Checked In'}
                    </div>

                    <div className="text-xs text-stone-500 mt-1.5 flex flex-wrap items-center justify-center sm:justify-start gap-3">
                      {activeSession?.checkInTime && (
                        <span>
                          Check-In:{' '}
                          <strong className="text-stone-800 font-mono">
                            {new Date(activeSession.checkInTime).toLocaleTimeString([], {
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </strong>
                        </span>
                      )}
                      {activeSession?.sessionNumber && (
                        <span>
                          Session: <strong>#{activeSession.sessionNumber}</strong>
                        </span>
                      )}
                      {summary?.status && (
                        <span>
                          Today Status: <strong>{getStatusBadge(summary.status)}</strong>
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right: Primary Action Controls */}
                <div className="w-full md:w-auto flex flex-col sm:flex-row items-center gap-3">
                  {!currentStatus.isCheckedIn ? (
                    <Button
                      size="lg"
                      disabled={isPunching || isAcquiring}
                      onClick={handleCheckIn}
                      className="w-full sm:w-auto px-8 py-4 text-base font-bold bg-emerald-600 hover:bg-emerald-700 text-white shadow-md hover:shadow-lg transition-all rounded-xl"
                    >
                      {isPunching ? (
                        <>
                          <RefreshCw className="h-5 w-5 mr-2 animate-spin" /> Verifying &
                          Punching...
                        </>
                      ) : (
                        <>
                          <LogIn className="h-5 w-5 mr-2" /> Check In Now
                        </>
                      )}
                    </Button>
                  ) : (
                    <>
                      {currentStatus.isOnBreak ? (
                        <Button
                          size="lg"
                          disabled={isPunching}
                          onClick={handleEndBreak}
                          className="w-full sm:w-auto px-6 py-3.5 font-bold bg-amber-600 hover:bg-amber-700 text-white rounded-xl shadow-sm"
                        >
                          {isPunching ? (
                            <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                          ) : (
                            <Coffee className="h-4 w-4 mr-2" />
                          )}
                          End Break
                        </Button>
                      ) : (
                        <Button
                          size="lg"
                          variant="secondary"
                          disabled={isPunching}
                          onClick={handleStartBreak}
                          className="w-full sm:w-auto px-5 py-3.5 font-semibold border-stone-300 text-stone-700 hover:bg-stone-50 rounded-xl"
                        >
                          {isPunching ? (
                            <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                          ) : (
                            <Coffee className="h-4 w-4 mr-2 text-amber-600" />
                          )}
                          Take Break
                        </Button>
                      )}

                      <Button
                        size="lg"
                        disabled={isPunching}
                        onClick={handleCheckOut}
                        className="w-full sm:w-auto px-6 py-3.5 font-bold bg-rose-600 hover:bg-rose-700 text-white rounded-xl shadow-sm"
                      >
                        {isPunching ? (
                          <RefreshCw className="h-4 w-4 mr-2 animate-spin" />
                        ) : (
                          <LogOut className="h-4 w-4 mr-2" />
                        )}
                        Check Out
                      </Button>
                    </>
                  )}
                </div>
              </div>

              {/* Working-Time Summary Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 mt-8 pt-6 border-t border-stone-100">
                <div className="p-3.5 bg-stone-50 rounded-xl">
                  <span className="text-[11px] font-medium text-stone-500 uppercase tracking-wider block">
                    Gross Time
                  </span>
                  <div className="text-xl font-bold font-mono text-stone-900 mt-1">
                    {formatMinutes(elapsedWorkMinutes + (summary?.totalBreakMinutes || 0))}
                  </div>
                  <span className="text-[10px] text-stone-400">Total elapsed hours</span>
                </div>

                <div className="p-3.5 bg-stone-50 rounded-xl">
                  <span className="text-[11px] font-medium text-stone-500 uppercase tracking-wider block">
                    Break Duration
                  </span>
                  <div className="text-xl font-bold font-mono text-stone-900 mt-1">
                    {formatMinutes(summary?.totalBreakMinutes || 0)}
                  </div>
                  <span className="text-[10px] text-stone-400">
                    Allowed: {policy?.maxDailyBreakMinutes || 60}m
                  </span>
                </div>

                <div className="p-3.5 bg-stone-50 rounded-xl">
                  <span className="text-[11px] font-medium text-stone-500 uppercase tracking-wider block">
                    Net Working Time
                  </span>
                  <div className="text-xl font-bold font-mono text-emerald-700 mt-1">
                    {formatMinutes(elapsedWorkMinutes)}
                  </div>
                  <span className="text-[10px] text-stone-400">
                    Target: {formatMinutes(policy?.fullDayThresholdMinutes || 420)}
                  </span>
                </div>

                <div className="p-3.5 bg-stone-50 rounded-xl">
                  <span className="text-[11px] font-medium text-stone-500 uppercase tracking-wider block">
                    Shift Adherence
                  </span>
                  <div className="text-lg font-bold text-stone-900 mt-1">
                    {summary?.lateMinutes && summary.lateMinutes > 0 ? (
                      <span className="text-amber-700">{summary.lateMinutes}m Late</span>
                    ) : (
                      <span className="text-emerald-700">On Time</span>
                    )}
                  </div>
                  <span className="text-[10px] text-stone-400">
                    OT: {summary?.overtimeMinutes || 0}m
                  </span>
                </div>
              </div>
            </Card>

            {/* Attendance History & Regularization Requests */}
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-stone-900 flex items-center gap-2">
                    <History className="h-5 w-5 text-stone-600" /> Attendance History
                  </h3>
                  <p className="text-xs text-stone-500">
                    Daily summaries, hours recorded, and attendance regularization requests.
                  </p>
                </div>
                <div className="flex items-center gap-2 self-start sm:self-auto">
                  <a
                    href="/requests"
                    className="inline-flex items-center px-3 py-1.5 text-xs font-semibold rounded-lg border border-stone-200 bg-white text-stone-700 hover:bg-stone-50 shadow-xs"
                  >
                    View All Requests →
                  </a>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setIsCorrectionModalOpen(true)}
                    className="border-stone-300 text-stone-700"
                  >
                    <FileEdit className="h-3.5 w-3.5 mr-1.5 text-amber-700" /> Request Correction
                  </Button>
                </div>
              </div>

              {/* Date Filters for History */}
              <div className="flex flex-wrap items-center gap-3 p-3 bg-stone-50/80 rounded-xl border border-stone-200/80 text-xs">
                <span className="font-semibold text-stone-600">Date Filter:</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-stone-500 text-[11px]">From:</span>
                  <input
                    type="date"
                    value={historyStartDate}
                    onChange={(e) => setHistoryStartDate(e.target.value)}
                    className="px-2.5 py-1 text-xs rounded-lg border border-stone-200 bg-white text-stone-800 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-stone-500 text-[11px]">To:</span>
                  <input
                    type="date"
                    value={historyEndDate}
                    onChange={(e) => setHistoryEndDate(e.target.value)}
                    className="px-2.5 py-1 text-xs rounded-lg border border-stone-200 bg-white text-stone-800 focus:outline-none focus:ring-1 focus:ring-amber-500"
                  />
                </div>
                <Button
                  size="sm"
                  onClick={() => loadHistoryAndCorrections(historyStartDate, historyEndDate)}
                  className="bg-stone-800 hover:bg-stone-900 text-white text-xs px-3 py-1 h-auto"
                >
                  Apply
                </Button>
                {(historyStartDate || historyEndDate) && (
                  <button
                    onClick={() => {
                      setHistoryStartDate('');
                      setHistoryEndDate('');
                      loadHistoryAndCorrections();
                    }}
                    className="text-stone-500 hover:text-stone-800 text-xs underline font-medium"
                  >
                    Clear Filter
                  </button>
                )}
              </div>

              {isLoadingHistory ? (
                <div className="space-y-3">
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                  <Skeleton className="h-12 w-full" />
                </div>
              ) : historyData.length === 0 ? (
                <Card className="p-8 text-center text-stone-500 text-xs border-dashed border-stone-300">
                  No historical records found for this employee profile yet.
                </Card>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
                  <table className="w-full text-left text-xs text-stone-700">
                    <thead className="bg-stone-50 text-[11px] font-semibold uppercase tracking-wider text-stone-500 border-b border-stone-200">
                      <tr>
                        <th className="py-3 px-4">Date</th>
                        <th className="py-3 px-4">Status</th>
                        <th className="py-3 px-4">First Punch</th>
                        <th className="py-3 px-4">Last Punch</th>
                        <th className="py-3 px-4">Net Hours</th>
                        <th className="py-3 px-4">Late / OT</th>
                        <th className="py-3 px-4 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-stone-100 font-medium">
                      {historyData.map((item: any) => (
                        <tr key={item.id} className="hover:bg-stone-50/70 transition-colors">
                          <td className="py-3.5 px-4 font-semibold text-stone-900 whitespace-nowrap">
                            {item.dateStr}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            {getStatusBadge(item.status)}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-stone-600 whitespace-nowrap">
                            {item.firstCheckIn
                              ? new Date(item.firstCheckIn).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : '—'}
                          </td>
                          <td className="py-3.5 px-4 font-mono text-stone-600 whitespace-nowrap">
                            {item.lastCheckOut
                              ? new Date(item.lastCheckOut).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : '—'}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap font-mono text-stone-800">
                            {item.netHours} hrs ({item.totalWorkMinutes}m)
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap text-stone-500">
                            {item.lateMinutes > 0 && (
                              <span className="text-amber-700 mr-2">{item.lateMinutes}m Late</span>
                            )}
                            {item.overtimeMinutes > 0 && (
                              <span className="text-emerald-700">+{item.overtimeMinutes}m OT</span>
                            )}
                            {item.lateMinutes === 0 && item.overtimeMinutes === 0 && '—'}
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap">
                            <button
                              onClick={() => {
                                setCorrectionTargetDate(item.dateStr);
                                setIsCorrectionModalOpen(true);
                              }}
                              className="text-[11px] font-semibold text-amber-700 hover:text-amber-800 hover:underline"
                            >
                              Regularize
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Submitted Correction Requests Drawer / Section */}
            {correctionsList.length > 0 && (
              <div className="space-y-3 pt-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-stone-500">
                  Your Recent Regularization Requests
                </h4>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {correctionsList.map((req: any) => {
                    const categoryLabel =
                      req.reasonCategory === 'MISSING_CHECKOUT'
                        ? 'Missing Check-Out'
                        : req.reasonCategory === 'WRONG_EVENT'
                          ? 'Wrong Event'
                          : req.reasonCategory === 'TECHNICAL_GLITCH'
                            ? 'Technical Glitch'
                            : req.reasonCategory === 'EMERGENCY'
                              ? 'Emergency'
                              : req.reasonCategory === 'OFFICIAL_DUTY'
                                ? 'Official Duty'
                                : req.reasonCategory || 'Discrepancy';

                    return (
                      <Card key={req.id} className="p-4 border-stone-200 text-xs space-y-2">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-stone-900">
                              {req.targetDate ? req.targetDate.split('T')[0] : '—'}
                            </span>
                            <Badge
                              variant="outline"
                              size="sm"
                              className="bg-stone-100 text-stone-700"
                            >
                              {categoryLabel}
                            </Badge>
                          </div>
                          <Badge
                            variant={
                              req.status === 'APPROVED'
                                ? 'success'
                                : req.status === 'REJECTED'
                                  ? 'danger'
                                  : 'warning'
                            }
                            size="sm"
                          >
                            {req.status}
                          </Badge>
                        </div>

                        {(req.requestedCheckIn || req.requestedCheckOut) && (
                          <div className="text-[11px] font-mono text-stone-600 bg-stone-50 px-2.5 py-1 rounded">
                            Requested:{' '}
                            {req.requestedCheckIn
                              ? new Date(req.requestedCheckIn).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : '09:00'}{' '}
                            –{' '}
                            {req.requestedCheckOut
                              ? new Date(req.requestedCheckOut).toLocaleTimeString([], {
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : '18:00'}
                          </div>
                        )}

                        <p className="text-stone-600 text-xs">
                          <strong>Reason:</strong> {req.explanation || req.reason}
                        </p>

                        {req.evidenceMetadata && (
                          <p className="text-[11px] text-amber-800 bg-amber-50/60 px-2 py-1 rounded border border-amber-200/50">
                            <strong>Evidence Reference:</strong>{' '}
                            {typeof req.evidenceMetadata === 'object'
                              ? req.evidenceMetadata.note || JSON.stringify(req.evidenceMetadata)
                              : req.evidenceMetadata}
                          </p>
                        )}

                        {req.decision && (
                          <div className="mt-2 pt-2 border-t border-stone-100 text-[11px] text-stone-500">
                            <strong>Reviewer Note:</strong>{' '}
                            {req.decision.reviewNotes || 'Reviewed by manager'}
                          </div>
                        )}
                      </Card>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        ) : activeTab === 'team' ? (
          /* =======================================================================
           * MANAGER TEAM ATTENDANCE TAB
           * ======================================================================= */
          <ManagerTeamAttendance
            onRefreshNeeded={loadTodayStatus}
            onSwitchToOrg={() => setActiveTab('operations')}
          />
        ) : (
          /* =======================================================================
           * ORGANIZATION OVERVIEW TAB (ADMIN / HR)
           * ======================================================================= */
          <HRAttendanceDashboard onRefreshNeeded={loadTodayStatus} />
        )}
      </div>

      {/* Geolocation Explainer Modal */}
      <Dialog
        isOpen={showGeoExplainer}
        onClose={() => setShowGeoExplainer(false)}
        title="Location Verification & Privacy Policy"
        maxWidth="md"
      >
        <div className="space-y-4 text-xs text-stone-600 leading-relaxed">
          <p>
            The HRMS attendance system uses <strong>high-accuracy client-side GPS</strong> solely
            during the moment you initiate a <strong>Check-In</strong>, <strong>Check-Out</strong>,
            or click <strong>Verify Location</strong>.
          </p>
          <div className="bg-stone-50 p-3 rounded-lg border border-stone-200 space-y-2">
            <div className="flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                <strong>No Continuous Tracking:</strong> Your device is NEVER tracked in the
                background. Location coordinates are only polled when you tap an action button.
              </span>
            </div>
            <div className="flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                <strong>Geofence Verification:</strong> The server computes mathematical Haversine
                distance from your assigned branch office without calling third-party map APIs.
              </span>
            </div>
            <div className="flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0 mt-0.5" />
              <span>
                <strong>Accuracy Standards:</strong> Mobile GPS coordinates must be within 100
                meters horizontal accuracy to protect against location spoofing or cell-tower
                errors.
              </span>
            </div>
          </div>
          <div className="flex justify-end pt-2">
            <Button size="sm" onClick={() => setShowGeoExplainer(false)}>
              Got it
            </Button>
          </div>
        </div>
      </Dialog>

      {/* UPDATE OFFICE GEOFENCE MODAL (ADMIN / HR) */}
      <Dialog
        isOpen={isUpdateLocationModalOpen}
        onClose={() => setIsUpdateLocationModalOpen(false)}
        title="Update Office Geofence to Current Location"
        maxWidth="md"
      >
        <form onSubmit={handleSaveGeofenceLocation} className="space-y-4 pt-1">
          <p className="text-xs text-stone-500">
            Admin & HR action: Update the physical GPS geofence perimeter coordinates for this
            office. You can capture your device&apos;s current live GPS or input exact coordinates.
          </p>

          {updateLocationError && (
            <div className="p-3 text-xs bg-rose-50 border border-rose-200 text-rose-700 rounded-lg flex items-start gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-600 mt-0.5" />
              <span>{updateLocationError}</span>
            </div>
          )}

          {/* Current Office Details Banner */}
          <div className="p-3 bg-stone-50 rounded-xl border border-stone-200 space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-stone-900 flex items-center gap-1.5">
                <Building className="h-3.5 w-3.5 text-stone-500" />
                {office?.name || 'Office Location'}
              </span>
              <Badge variant="outline" className="text-[10px] bg-white text-stone-600">
                Current: {office?.geofenceRadiusMeters || 100}m radius
              </Badge>
            </div>
            {office?.latitude !== undefined && office?.longitude !== undefined && (
              <p className="text-[11px] text-stone-500 font-mono">
                Existing Config: {office.latitude}, {office.longitude}
              </p>
            )}
          </div>

          {/* Live Device GPS Capture */}
          <div className="p-3.5 bg-amber-50/70 rounded-xl border border-amber-200/80 space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                <Compass className="h-4 w-4 text-amber-800" />
                Device Live GPS
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={handleDetectCurrentLocation}
                disabled={isDetectingLiveGps}
                className="h-7 text-xs bg-white border-amber-300 text-amber-900 hover:bg-amber-100/80 shadow-2xs"
              >
                <RefreshCw className={`h-3 w-3 mr-1 ${isDetectingLiveGps ? 'animate-spin' : ''}`} />
                {isDetectingLiveGps ? 'Capturing GPS...' : 'Capture My Live GPS'}
              </Button>
            </div>

            {liveGpsAccuracy !== null ? (
              liveGpsAccuracy > 500 ? (
                <div className="space-y-1.5 p-2.5 text-[11px] text-amber-950 bg-amber-100/80 rounded-lg border border-amber-300">
                  <div className="flex items-center gap-1.5 font-bold text-amber-900">
                    <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0" />
                    <span>Coarse IP Geolocation: ±{liveGpsAccuracy}m</span>
                  </div>
                  <p className="text-amber-800 text-[10.5px] leading-relaxed">
                    MacBooks lack hardware GPS chips and estimate position using the telecom ISP
                    router (Baramati town, ~4.4km away). To allow check-in on this Mac, select the{' '}
                    <strong>5km (Mac/ISP)</strong> preset below, or enable Wi-Fi in Mac Location
                    Services.
                  </p>
                </div>
              ) : (
                <div className="flex items-center gap-2 text-[11px] text-emerald-800 bg-emerald-50/80 px-2.5 py-1 rounded border border-emerald-200">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 shrink-0" />
                  <span>
                    Live device coordinates captured successfully with accuracy{' '}
                    <strong>±{liveGpsAccuracy}m</strong>.
                  </span>
                </div>
              )
            ) : (
              <p className="text-[11px] text-amber-800/80">
                Click &quot;Capture My Live GPS&quot; while standing at the office to automatically
                record your location.
              </p>
            )}
          </div>

          {/* Coordinates Inputs */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Latitude *</label>
              <input
                type="number"
                step="any"
                required
                value={geofenceLat}
                onChange={(e) => setGeofenceLat(e.target.value)}
                placeholder="e.g. 18.153100"
                className="w-full text-xs font-mono px-3 py-2 border border-stone-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-700 bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-stone-700 mb-1">Longitude *</label>
              <input
                type="number"
                step="any"
                required
                value={geofenceLng}
                onChange={(e) => setGeofenceLng(e.target.value)}
                placeholder="e.g. 74.578600"
                className="w-full text-xs font-mono px-3 py-2 border border-stone-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-700 bg-white"
              />
            </div>
          </div>

          {/* Geofence Perimeter Radius */}
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs font-semibold text-stone-700">
                Geofence Radius (Meters) *
              </label>
              <span className="text-[11px] font-mono text-stone-500">{geofenceRadius} meters</span>
            </div>
            <div className="flex items-center gap-2 mb-1.5">
              <input
                type="number"
                min={20}
                max={5000}
                required
                value={geofenceRadius}
                onChange={(e) => setGeofenceRadius(Number(e.target.value))}
                className="w-28 text-xs font-mono px-3 py-1.5 border border-stone-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-700 bg-white"
              />
              <div className="flex flex-wrap items-center gap-1">
                {[50, 100, 150, 200, 300, 500, 1000, 5000].map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setGeofenceRadius(r)}
                    className={`px-2 py-1 text-[11px] rounded font-medium transition-colors ${
                      geofenceRadius === r
                        ? 'bg-amber-800 text-white shadow-xs'
                        : 'bg-stone-100 text-stone-700 hover:bg-stone-200'
                    }`}
                  >
                    {r >= 1000 ? `${r / 1000}km` : `${r}m`}
                    {r === 5000 ? ' (Mac/ISP)' : ''}
                  </button>
                ))}
              </div>
            </div>
            <p className="text-[11px] text-stone-400">
              Radius covers the perimeter where check-ins are allowed (100m to 200m for mobile
              phones with GPS; 5000m recommended for laptops on Wi-Fi/ISP).
            </p>
          </div>

          {/* Address / Landmark */}
          <div>
            <label className="block text-xs font-semibold text-stone-700 mb-1">
              Address / Campus Landmark
            </label>
            <input
              type="text"
              value={geofenceAddress}
              onChange={(e) => setGeofenceAddress(e.target.value)}
              placeholder="e.g. ADT AI Training Foundation, Shardanagar, Baramati"
              className="w-full text-xs px-3 py-2 border border-stone-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-amber-700 bg-white"
            />
          </div>

          <div className="sticky bottom-0 bg-white/95 backdrop-blur-xs flex justify-end gap-2 pt-3 pb-1 border-t border-stone-200 mt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => setIsUpdateLocationModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={isUpdatingLocation || !geofenceLat || !geofenceLng}
              className="bg-amber-800 hover:bg-amber-900 text-white text-xs h-9"
            >
              {isUpdatingLocation ? (
                <>
                  <RefreshCw className="h-3 w-3 mr-1.5 animate-spin" />
                  Saving Geofence...
                </>
              ) : (
                'Save Live Geofence Location'
              )}
            </Button>
          </div>
        </form>
      </Dialog>

      {/* Attendance Regularization / Correction Request Modal */}
      <Dialog
        isOpen={isCorrectionModalOpen}
        onClose={() => setIsCorrectionModalOpen(false)}
        title="Request Attendance Correction"
        maxWidth="md"
      >
        <form onSubmit={handleSubmitCorrection} className="space-y-4 text-xs">
          {correctionError && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-lg text-rose-700 flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{correctionError}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="font-semibold text-stone-700 block mb-1">Target Working Date</label>
              <input
                type="date"
                required
                value={correctionTargetDate}
                onChange={(e) => setCorrectionTargetDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 text-stone-900 font-mono text-xs focus:ring-1 focus:ring-amber-500"
              />
            </div>
            <div>
              <label className="font-semibold text-stone-700 block mb-1">Reason Category</label>
              <select
                value={correctionCategory}
                onChange={(e) => setCorrectionCategory(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 text-stone-900 text-xs focus:ring-1 focus:ring-amber-500"
              >
                <option value="MISSING_CHECKOUT">
                  Missing Check-Out (Punch Forgotten/System Error)
                </option>
                <option value="WRONG_EVENT">Wrong Event / Mis-punch Sequence</option>
                <option value="TECHNICAL_GLITCH">App or Biometric Device Technical Glitch</option>
                <option value="EMERGENCY">Medical or Personal Emergency</option>
                <option value="OFFICIAL_DUTY">On Official Duty / Client Site Visit</option>
                <option value="OTHER">Other Circumstances</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-semibold text-stone-700 block mb-1">Requested Check-In</label>
              <input
                type="time"
                value={requestedCheckInTime}
                onChange={(e) => setRequestedCheckInTime(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 text-stone-900 font-mono text-xs focus:ring-1 focus:ring-amber-500"
              />
            </div>
            <div>
              <label className="font-semibold text-stone-700 block mb-1">Requested Check-Out</label>
              <input
                type="time"
                value={requestedCheckOutTime}
                onChange={(e) => setRequestedCheckOutTime(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-stone-300 text-stone-900 font-mono text-xs focus:ring-1 focus:ring-amber-500"
              />
            </div>
          </div>

          <div>
            <label className="font-semibold text-stone-700 block mb-1">
              Justification & Explanation <span className="text-rose-500">*</span>
            </label>
            <textarea
              required
              rows={3}
              value={correctionReason}
              onChange={(e) => setCorrectionReason(e.target.value)}
              placeholder="Explain why punch was missed or discrepancy occurred (e.g., GPS network failure, official site visit, forgot to punch)..."
              className="w-full px-3 py-2 rounded-lg border border-stone-300 text-stone-900 text-xs focus:ring-1 focus:ring-amber-500"
            />
          </div>

          <div>
            <label className="font-semibold text-stone-700 block mb-1">
              Evidence Reference{' '}
              <span className="text-stone-400 font-normal">
                (Optional ticket #, email ref, or note)
              </span>
            </label>
            <input
              type="text"
              value={correctionEvidence}
              onChange={(e) => setCorrectionEvidence(e.target.value)}
              placeholder="e.g. IT-Helpdesk #8920, Approved by Team Lead on Slack"
              className="w-full px-3 py-2 rounded-lg border border-stone-300 text-stone-900 text-xs focus:ring-1 focus:ring-amber-500"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-stone-100">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setIsCorrectionModalOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={isSubmittingCorrection}
              className="bg-amber-600 hover:bg-amber-700 text-white font-semibold"
            >
              {isSubmittingCorrection ? (
                <>
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5 animate-spin" /> Submitting...
                </>
              ) : (
                <>
                  <Send className="h-3.5 w-3.5 mr-1.5" /> Submit Request
                </>
              )}
            </Button>
          </div>
        </form>
      </Dialog>
    </AppShell>
  );
}
