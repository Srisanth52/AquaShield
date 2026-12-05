/**
 * AquaShield Frontend Dynamic Scaling Application Logic
 */

const socket = io();

let realtimeChart = null;
let fingerprintChart = null;

// DOM Element References
const connDot = document.getElementById('conn-dot');
const connText = document.getElementById('conn-text');

// Diagnostic Cause Panel Elements
const diagCard = document.getElementById('diagnostic-card');
const diagIconWrap = document.getElementById('diag-icon-wrap');
const diagTitle = document.getElementById('diag-title');
const diagConfBadge = document.getElementById('diag-conf-badge');
const diagSubtitle = document.getElementById('diag-subtitle');
const diagSeverity = document.getElementById('diag-severity');
const diagEvidenceList = document.getElementById('diag-evidence-list');
const diagActionText = document.getElementById('diag-action-text');

// Tank & Telemetry Elements
const waterFill = document.getElementById('water-fill');
const tankPercentage = document.getElementById('tank-percentage');
const tankLiters = document.getElementById('tank-liters');
const maxCapDisplay = document.getElementById('max-cap-display');
const sensorDistVal = document.getElementById('sensor-dist-val');

const inletFlowVal = document.getElementById('inlet-flow-val');
const outletFlowVal = document.getElementById('outlet-flow-val');
const totalInlet = document.getElementById('total-inlet');
const totalOutlet = document.getElementById('total-outlet');
const sensorHealthTxt = document.getElementById('sensor-health-txt');

// Mass Balance Elements
const valVExpected = document.getElementById('val-v-expected');
const valVActual = document.getElementById('val-v-actual');
const valNoiseMargin = document.getElementById('val-noise-margin');
const valVUnexplained = document.getElementById('val-v-unexplained');

// Fingerprint Elements
const valBaselineAvg = document.getElementById('val-baseline-avg');
const valSpikeThresh = document.getElementById('val-spike-thresh');

const alertsTbody = document.getElementById('alerts-tbody');

document.addEventListener('DOMContentLoaded', () => {
  if (window.lucide) lucide.createIcons();
  initCharts();
});

// -----------------------------------------------------------------------------
// SOCKET.IO EVENT LISTENERS
// -----------------------------------------------------------------------------
socket.on('connect', () => {
  connDot.className = "w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse";
  connText.textContent = "Live Connected";
});

socket.on('disconnect', () => {
  connDot.className = "w-2.5 h-2.5 rounded-full bg-red-500 animate-pulse";
  connText.textContent = "Disconnected";
});

socket.on('init', (data) => {
  updateDashboard(data.systemState);
  renderAlertsTable(data.alertsHistory);
  updateFingerprintChart(data.hourlyUsageProfile);
  initRealtimeChartHistory(data.telemetryHistory);
});

socket.on('telemetry', (state) => {
  updateDashboard(state);
});

socket.on('new_alert', () => {
  fetchStatus();
});

socket.on('alert_ack', () => {
  fetchStatus();
});

// Helper for dynamic decimal precision based on capacity scale
function formatLit(val, capacity) {
  if (val === undefined || isNaN(val)) return "0.0 L";
  const precision = capacity <= 50 ? 2 : 1;
  return `${val.toFixed(precision)} L`;
}

function formatRate(val, capacity) {
  if (val === undefined || isNaN(val)) return "0.0 L/min";
  const precision = capacity <= 50 ? 2 : 1;
  return `${val.toFixed(precision)} L/min`;
}

// -----------------------------------------------------------------------------
// DASHBOARD UPDATE ENGINE (Dynamically Scales ALL Metrics Across the UI!)
// -----------------------------------------------------------------------------
function updateDashboard(state) {
  const cap = state.tankCapacityLiters || 1000;
  const precision = cap <= 50 ? 2 : 1;

  // 1. Card 1: Tank Fill, Volume & Live Sensor Distance Reading
  const levelPct = Math.round(state.waterLevelPercent);
  waterFill.style.height = `${levelPct}%`;
  tankPercentage.textContent = `${levelPct}%`;
  tankLiters.textContent = formatLit(state.currentVolumeLiters, cap);
  maxCapDisplay.textContent = formatLit(cap, cap);

  const sensorSourceBadge = document.getElementById('sensor-source-badge');
  if (sensorDistVal && state.sensorDistanceCM !== undefined) {
    sensorDistVal.textContent = `${state.sensorDistanceCM.toFixed(1)} cm`;
    if (sensorSourceBadge) {
      if (state.isHardwareUltrasonic) {
        sensorSourceBadge.className = "px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 animate-pulse";
        sensorSourceBadge.textContent = "HW Live";
      } else {
        sensorSourceBadge.className = "px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30";
        sensorSourceBadge.textContent = "Auto-Standby";
      }
    }
  }

  // 2. Card 2: Flow Telemetry Meters & Total Volume
  inletFlowVal.textContent = formatRate(state.inletFlowLMin, cap);
  outletFlowVal.textContent = formatRate(state.outletFlowLMin, cap);
  totalInlet.textContent = `Tot: ${formatLit(state.totalInletLiters, cap)}`;
  totalOutlet.textContent = `Tot: ${formatLit(state.totalOutletLiters, cap)}`;

  const flowHwBadge = document.getElementById('flow-hw-badge');
  if (flowHwBadge) {
    if (state.isHardwareFlow || (state.inletPulses > 0)) {
      flowHwBadge.className = "px-1.5 py-0.5 rounded text-[9px] font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/40 animate-pulse";
      flowHwBadge.textContent = `HW Live (${state.inletPulses || 0} p)`;
    } else {
      flowHwBadge.className = "hidden";
    }
  }

  if (state.sensorFaultDetected) {
    sensorHealthTxt.textContent = "FAULT DETECTED";
    sensorHealthTxt.className = "text-red-400 font-semibold animate-pulse";
  } else if (state.isHardwareUltrasonic) {
    sensorHealthTxt.textContent = "ULTRASONIC HW CONNECTED";
    sensorHealthTxt.className = "text-emerald-400 font-semibold";
  } else {
    sensorHealthTxt.textContent = "HEALTHY (Auto-Standby)";
    sensorHealthTxt.className = "text-emerald-400 font-semibold";
  }

  // 3. Card 3: Calibration Mass Balance (Scaled for Capacity!)
  valVExpected.textContent = formatLit(state.expectedVolumeLiters, cap);
  valVActual.textContent = formatLit(state.currentVolumeLiters, cap);
  valNoiseMargin.textContent = `±${(state.sensorNoiseMarginLiters || 0.15).toFixed(precision)} L`;
  valVUnexplained.textContent = formatLit(state.unexplainedLossLiters, cap);

  // 4. Card 4: Water Usage Fingerprint & Baselines (Scaled for Capacity!)
  if (valBaselineAvg) {
    valBaselineAvg.textContent = `${(state.baselineHourlyAvgLhr || 22.5).toFixed(precision)} L/hr`;
  }
  if (valSpikeThresh) {
    valSpikeThresh.textContent = `${(state.spikeThresholdLhr || 65.0).toFixed(precision)} L/hr`;
  }

  // 5. Diagnostic Cause Classifier & Confidence Card
  updateDiagnosticCard(state);

  // 6. Realtime Dynamic Dynamics Chart
  if (realtimeChart) {
    const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    realtimeChart.data.labels.push(timeLabel);
    realtimeChart.data.datasets[0].data.push(levelPct);
    realtimeChart.data.datasets[1].data.push(state.inletFlowLMin);
    realtimeChart.data.datasets[2].data.push(state.outletFlowLMin);

    if (realtimeChart.data.labels.length > 20) {
      realtimeChart.data.labels.shift();
      realtimeChart.data.datasets[0].data.shift();
      realtimeChart.data.datasets[1].data.shift();
      realtimeChart.data.datasets[2].data.shift();
    }
    realtimeChart.update('quiet');
  }
}

function updateDiagnosticCard(state) {
  diagTitle.textContent = state.diagnosisCode.replace(/_/g, ' ');
  diagConfBadge.textContent = `${state.confidenceScore || 100}% CONFIDENCE`;
  diagSeverity.textContent = state.severityLevel || "LOW";

  if (state.diagnosticEvidence && state.diagnosticEvidence.length > 0) {
    diagEvidenceList.innerHTML = state.diagnosticEvidence.map(e => `<li>${e}</li>`).join('');
  }

  diagActionText.textContent = state.recommendedAction || "No action required.";

  switch (state.diagnosisCode) {
    case "SUSPECTED_PIPE_LEAK":
      diagCard.className = "bg-slate-900/90 border border-red-500/50 rounded-2xl p-5 shadow-2xl relative overflow-hidden transition-all duration-300";
      diagIconWrap.className = "p-3 rounded-xl bg-red-500/20 text-red-400 border border-red-500/30";
      diagIconWrap.innerHTML = `<i data-lucide="alert-triangle" class="w-7 h-7"></i>`;
      diagConfBadge.className = "px-2.5 py-0.5 text-xs font-extrabold rounded-full bg-red-500/20 text-red-400 border border-red-500/30";
      diagSeverity.className = "text-xs font-bold text-red-400 animate-pulse";
      diagSubtitle.textContent = "Moisture probe triggered near pipe joint + unexplained level drop.";
      break;

    case "POSSIBLE_TANK_LOSS":
      diagCard.className = "bg-slate-900/90 border border-amber-500/50 rounded-2xl p-5 shadow-2xl relative overflow-hidden transition-all duration-300";
      diagIconWrap.className = "p-3 rounded-xl bg-amber-500/20 text-amber-400 border border-amber-500/30";
      diagIconWrap.innerHTML = `<i data-lucide="alert-octagon" class="w-7 h-7"></i>`;
      diagConfBadge.className = "px-2.5 py-0.5 text-xs font-extrabold rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30";
      diagSeverity.className = "text-xs font-bold text-amber-400";
      diagSubtitle.textContent = "Unexplained tank volume drop exceeds sensor noise tolerance margin.";
      break;

    case "UNUSUAL_CONSUMPTION":
      diagCard.className = "bg-slate-900/90 border border-blue-500/50 rounded-2xl p-5 shadow-2xl relative overflow-hidden transition-all duration-300";
      diagIconWrap.className = "p-3 rounded-xl bg-blue-500/20 text-blue-400 border border-blue-500/30";
      diagIconWrap.innerHTML = `<i data-lucide="trending-up" class="w-7 h-7"></i>`;
      diagConfBadge.className = "px-2.5 py-0.5 text-xs font-extrabold rounded-full bg-blue-500/20 text-blue-400 border border-blue-500/30";
      diagSeverity.className = "text-xs font-bold text-blue-400";
      diagSubtitle.textContent = "High outlet flow registered; consumption matches level drop.";
      break;

    case "SENSOR_FAULT":
      diagCard.className = "bg-slate-900/90 border border-purple-500/50 rounded-2xl p-5 shadow-2xl relative overflow-hidden transition-all duration-300";
      diagIconWrap.className = "p-3 rounded-xl bg-purple-500/20 text-purple-400 border border-purple-500/30";
      diagIconWrap.innerHTML = `<i data-lucide="zap-off" class="w-7 h-7"></i>`;
      diagConfBadge.className = "px-2.5 py-0.5 text-xs font-extrabold rounded-full bg-purple-500/20 text-purple-400 border border-purple-500/30";
      diagSeverity.className = "text-xs font-bold text-purple-400";
      diagSubtitle.textContent = "Ultrasonic sensor returning out-of-bounds reading or timeout.";
      break;

    default:
      diagCard.className = "bg-slate-900/90 border border-emerald-500/30 rounded-2xl p-5 shadow-2xl relative overflow-hidden transition-all duration-300";
      diagIconWrap.className = "p-3 rounded-xl bg-emerald-500/20 text-emerald-400 border border-emerald-500/30";
      diagIconWrap.innerHTML = `<i data-lucide="check-circle" class="w-7 h-7"></i>`;
      diagConfBadge.className = "px-2.5 py-0.5 text-xs font-extrabold rounded-full bg-emerald-500/20 text-emerald-400 border border-emerald-500/30";
      diagSeverity.className = "text-xs font-bold text-emerald-400";
      diagSubtitle.textContent = "Water balance and sensor metrics fully calibrated.";
      break;
  }

  if (window.lucide) lucide.createIcons();
}

// -----------------------------------------------------------------------------
// FRONTEND TANK CALIBRATION MODAL CONTROLS
// -----------------------------------------------------------------------------
function toggleConfigModal() {
  const modal = document.getElementById('config-modal');
  modal.classList.toggle('hidden');
}

async function applyTankConfig() {
  const capacity = parseFloat(document.getElementById('input-capacity').value);
  const tankHeight = parseFloat(document.getElementById('input-height').value);
  const sensorFullDist = parseFloat(document.getElementById('input-offset').value);

  if (isNaN(capacity) || capacity <= 0) {
    alert("Please enter a valid tank capacity in Liters (e.g., 10 for model or 1000 for full tank).");
    return;
  }

  try {
    const res = await fetch('/api/tank/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ capacity, tankHeight, sensorFullDist })
    });
    const data = await res.json();
    console.log("[Dynamic Sensor Scale Saved]", data);
    toggleConfigModal();
  } catch (err) {
    console.error("Failed to apply sensor calibration:", err);
  }
}

// -----------------------------------------------------------------------------
// ALERT LOG TABLE
// -----------------------------------------------------------------------------
function renderAlertsTable(alerts) {
  if (!alerts || alerts.length === 0) {
    alertsTbody.innerHTML = `<tr><td colspan="6" class="py-4 text-center text-slate-500">No diagnostic logs recorded.</td></tr>`;
    return;
  }

  alertsTbody.innerHTML = alerts.map(a => `
    <tr class="hover:bg-slate-800/40 transition">
      <td class="py-2.5 px-3 font-mono text-slate-400">${a.timestamp}</td>
      <td class="py-2.5 px-3">
        <span class="px-2 py-0.5 rounded text-[10px] font-bold bg-slate-800 text-slate-200 border border-slate-700">
          ${(a.type || "NORMAL_OPERATION").replace(/_/g, ' ')}
        </span>
      </td>
      <td class="py-2.5 px-3 font-mono text-cyan-400 font-semibold">${a.confidence || 100}%</td>
      <td class="py-2.5 px-3 font-bold ${getSeverityClass(a.severity)}">${a.severity || 'LOW'}</td>
      <td class="py-2.5 px-3 text-slate-300 text-[11px]">${a.message}</td>
      <td class="py-2.5 px-3 text-right">
        ${!a.acknowledged ? 
          `<button onclick="ackAlert('${a.id}')" class="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-200 border border-slate-700">Ack</button>` : 
          '<span class="text-slate-600 text-[11px]">—</span>'}
      </td>
    </tr>
  `).join('');
}

function getSeverityClass(sev) {
  switch (sev) {
    case 'CRITICAL': return 'text-red-400';
    case 'HIGH': return 'text-amber-400';
    case 'MEDIUM': return 'text-blue-400';
    default: return 'text-emerald-400';
  }
}

// -----------------------------------------------------------------------------
// CONTROLS & API CALLS
// -----------------------------------------------------------------------------
async function setSimMode(mode) {
  try {
    const res = await fetch('/api/simulator/mode', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode })
    });
    const data = await res.json();
    console.log("[Mode Switched]", data);
  } catch (err) {
    console.error("Failed to switch mode:", err);
  }
}

async function ackAlert(alertId) {
  try {
    await fetch('/api/alerts/acknowledge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ alertId })
    });
  } catch (err) {
    console.error("Failed to ack alert:", err);
  }
}

async function refreshWaterLevel() {
  const btn = document.getElementById('refresh-tank-btn');
  const icon = document.getElementById('refresh-tank-icon');
  
  if (icon) icon.classList.add('animate-spin');
  if (btn) btn.disabled = true;

  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    if (data && data.systemState) {
      updateDashboard(data.systemState);
      renderAlertsTable(data.alertsHistory);
      updateFingerprintChart(data.hourlyUsageProfile);
      if (data.telemetryHistory) {
        initRealtimeChartHistory(data.telemetryHistory);
      }
    }
  } catch (err) {
    console.error("Failed to refresh water level:", err);
  } finally {
    setTimeout(() => {
      if (icon) icon.classList.remove('animate-spin');
      if (btn) btn.disabled = false;
    }, 450);
  }
}

async function fetchStatus() {
  try {
    const res = await fetch('/api/status');
    const data = await res.json();
    if (data && data.systemState) {
      updateDashboard(data.systemState);
    }
    renderAlertsTable(data.alertsHistory);
    updateFingerprintChart(data.hourlyUsageProfile);
  } catch (err) {
    console.error("Failed to fetch status:", err);
  }
}

// -----------------------------------------------------------------------------
// CHART INITIALIZATION
// -----------------------------------------------------------------------------
function initCharts() {
  const ctxRt = document.getElementById('realtimeChart').getContext('2d');
  realtimeChart = new Chart(ctxRt, {
    type: 'line',
    data: {
      labels: [],
      datasets: [
        { label: 'Level (%)', data: [], borderColor: '#06b6d4', backgroundColor: 'rgba(6, 182, 212, 0.1)', fill: true, tension: 0.3, yAxisID: 'y' },
        { label: 'Inlet (L/min)', data: [], borderColor: '#10b981', borderDash: [5, 5], tension: 0.2, yAxisID: 'y1' },
        { label: 'Outlet (L/min)', data: [], borderColor: '#3b82f6', borderDash: [2, 2], tension: 0.2, yAxisID: 'y1' }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { ticks: { color: '#64748b', font: { size: 10 } }, grid: { color: '#1e293b' } },
        y: { min: 0, max: 100, ticks: { color: '#06b6d4' }, grid: { color: '#1e293b' } },
        y1: { position: 'right', min: 0, ticks: { color: '#3b82f6' }, grid: { display: false } }
      },
      plugins: { legend: { labels: { color: '#94a3b8', font: { size: 11 } } } }
    }
  });

  const ctxFp = document.getElementById('fingerprintChart').getContext('2d');
  const hours = Array.from({ length: 24 }, (_, i) => `${i.toString().padStart(2, '0')}:00`);
  fingerprintChart = new Chart(ctxFp, {
    type: 'bar',
    data: {
      labels: hours,
      datasets: [{
        label: 'Adaptive Usage Baseline (L)',
        data: [],
        backgroundColor: hours.map((_, i) => (i >= 1 && i <= 4) ? 'rgba(168, 85, 247, 0.6)' : 'rgba(59, 130, 246, 0.5)'),
        borderColor: hours.map((_, i) => (i >= 1 && i <= 4) ? '#a855f7' : '#3b82f6'),
        borderWidth: 1,
        borderRadius: 4
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { ticks: { color: '#64748b', font: { size: 9 } }, grid: { display: false } },
        y: { ticks: { color: '#64748b' }, grid: { color: '#1e293b' } }
      },
      plugins: { legend: { labels: { color: '#94a3b8', font: { size: 11 } } } }
    }
  });
}

function updateFingerprintChart(profile) {
  if (fingerprintChart && profile) {
    fingerprintChart.data.datasets[0].data = profile;
    fingerprintChart.update();
  }
}

function initRealtimeChartHistory(history) {
  if (!realtimeChart || !history) return;
  realtimeChart.data.labels = history.map(h => h.time);
  realtimeChart.data.datasets[0].data = history.map(h => h.level);
  realtimeChart.data.datasets[1].data = history.map(h => h.inlet);
  realtimeChart.data.datasets[2].data = history.map(h => h.outlet);
  realtimeChart.update();
}
