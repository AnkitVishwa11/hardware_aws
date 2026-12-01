import React, { useEffect, useState } from 'react';
import { X, Sliders, CheckCircle2, RotateCcw, Shield, RefreshCw } from 'lucide-react';

export interface FanGuardSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentBaselineRms: number | null;
  onSaveBaseline: (newRms: number) => Promise<boolean>;
  onRelearnBaseline?: () => Promise<boolean>;
  isDemo: boolean;
}

export const FanGuardSettingsModal: React.FC<FanGuardSettingsModalProps> = ({
  isOpen,
  onClose,
  currentBaselineRms,
  onSaveBaseline,
  onRelearnBaseline,
  isDemo
}) => {
  const [baselineInput, setBaselineInput] = useState<string>('');
  const [isRelearning, setIsRelearning] = useState<boolean>(false);

  // Pre-fill with the current baseline each time the modal opens
  useEffect(() => {
    if (isOpen) setBaselineInput(currentBaselineRms !== null ? currentBaselineRms.toFixed(4) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);
  const [warningThreshold, setWarningThreshold] = useState<number>(20);
  const [criticalThreshold, setCriticalThreshold] = useState<number>(50);
  const [persistenceWindows, setPersistenceWindows] = useState<number>(3);
  const [hysteresisPct, setHysteresisPct] = useState<number>(5);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [saveSuccess, setSaveSuccess] = useState<boolean>(false);

  if (!isOpen) return null;

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const val = parseFloat(baselineInput);
    if (isNaN(val) || val <= 0) return;

    setIsSaving(true);
    const success = await onSaveBaseline(val);
    setIsSaving(false);
    if (success) {
      setSaveSuccess(true);
      setTimeout(() => {
        setSaveSuccess(false);
        onClose();
      }, 1200);
    }
  };

  const handleRelearn = async () => {
    if (!onRelearnBaseline) return;
    setIsRelearning(true);
    const success = await onRelearnBaseline();
    setIsRelearning(false);
    if (success) onClose();
  };

  const handleResetDefaults = () => {
    setBaselineInput('0.0300');
    setWarningThreshold(20);
    setCriticalThreshold(50);
    setPersistenceWindows(3);
    setHysteresisPct(5);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
      <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 duration-150">
        
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-cyan-100 text-cyan-700">
              <Sliders className="h-5 w-5" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-base">FanGuard Intelligence Settings</h3>
              <p className="text-2xs text-slate-500">Configure baseline calibration, anomaly thresholds & hysteresis</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-4 space-y-4 text-xs">
          
          {/* Baseline RMS Setting */}
          <div className="rounded-xl bg-slate-50 p-4 border border-slate-100 space-y-2">
            <label className="font-bold text-slate-800 flex items-center justify-between">
              <span>Healthy Vibration Baseline RMS (m/s²)</span>
              <span className="text-2xs font-mono text-cyan-700 font-bold">
                {currentBaselineRms !== null ? `${currentBaselineRms.toFixed(4)} m/s² current` : 'learning from live data'}
              </span>
            </label>
            <p className="text-2xs text-slate-500">
              Reference dynamic acceleration captured during healthy, stable operating conditions.
            </p>
            <input
              type="number"
              step="0.0001"
              min="0.005"
              max="20"
              value={baselineInput}
              onChange={(e) => setBaselineInput(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-mono font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-cyan-500"
              required
            />
            {!isDemo && onRelearnBaseline && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <span className="text-2xs text-slate-500">
                  Or discard it and let the server learn a new baseline from the next live windows (fan running normally).
                </span>
                <button
                  type="button"
                  onClick={handleRelearn}
                  disabled={isRelearning}
                  className="flex shrink-0 items-center gap-1.5 rounded-lg border border-cyan-300 bg-white px-2.5 py-1 text-2xs font-bold text-cyan-700 hover:bg-cyan-50 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isRelearning ? 'animate-spin' : ''}`} />
                  <span>{isRelearning ? 'Resetting...' : 'Re-learn automatically'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Anomaly Thresholds Grid */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-slate-700 block mb-1">
                Warning Threshold (%)
              </label>
              <input
                type="number"
                min="5"
                max="100"
                value={warningThreshold}
                onChange={(e) => setWarningThreshold(parseInt(e.target.value, 10))}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-slate-800"
              />
              <span className="text-2xs text-slate-400 mt-0.5 block">Triggers provisional WATCH</span>
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">
                Critical Threshold (%)
              </label>
              <input
                type="number"
                min="10"
                max="300"
                value={criticalThreshold}
                onChange={(e) => setCriticalThreshold(parseInt(e.target.value, 10))}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-slate-800"
              />
              <span className="text-2xs text-slate-400 mt-0.5 block">Triggers ABNORMAL Alert</span>
            </div>
          </div>

          {/* Persistence Windows & Hysteresis */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="font-bold text-slate-700 block mb-1">
                Persistence Windows
              </label>
              <input
                type="number"
                min="1"
                max="10"
                value={persistenceWindows}
                onChange={(e) => setPersistenceWindows(parseInt(e.target.value, 10))}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-slate-800"
              />
              <span className="text-2xs text-slate-400 mt-0.5 block">Consecutive 1s windows</span>
            </div>

            <div>
              <label className="font-bold text-slate-700 block mb-1">
                Hysteresis Clearance (%)
              </label>
              <input
                type="number"
                min="1"
                max="20"
                value={hysteresisPct}
                onChange={(e) => setHysteresisPct(parseInt(e.target.value, 10))}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 font-mono text-slate-800"
              />
              <span className="text-2xs text-slate-400 mt-0.5 block">Eliminates state flickering</span>
            </div>
          </div>

          {/* Mode Notice */}
          <div className="rounded-xl bg-cyan-50/70 p-3 text-2xs text-cyan-800 border border-cyan-200/60 flex items-center gap-2">
            <Shield className="h-4 w-4 shrink-0 text-cyan-600" />
            <span>
              {isDemo 
                ? 'Applying settings will immediately update the DEMO Mode simulation parameters.'
                : 'Saving will calibrate and update the healthy baseline in the PostgreSQL database and broadcast to the device.'
              }
            </span>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-between pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={handleResetDefaults}
              className="flex items-center gap-1.5 text-slate-500 hover:text-slate-800 text-xs font-medium"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Reset Defaults</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-600 hover:bg-slate-100"
              >
                Cancel
              </button>

              <button
                type="submit"
                disabled={isSaving}
                className="flex items-center gap-1.5 rounded-lg bg-cyan-600 px-4 py-1.5 font-bold text-white hover:bg-cyan-700 shadow-xs disabled:opacity-50"
              >
                {saveSuccess ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" />
                    <span>Saved!</span>
                  </>
                ) : (
                  <span>{isSaving ? 'Calibrating...' : 'Apply Baseline'}</span>
                )}
              </button>
            </div>
          </div>

        </form>
      </div>
    </div>
  );
};

