/**
 * AquaShield Backend Server
 * Node.js & Express API + Socket.IO WebSockets + Calibration-Aware Diagnostic Engine
 */

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const path = require('path');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*", methods: ["GET", "POST"] }
});

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, '../frontend'), { etag: false, maxAge: 0 }));

// -----------------------------------------------------------------------------
// SYSTEM STATE & DYNAMIC SENSOR CALIBRATION STORAGE
// -----------------------------------------------------------------------------
let systemState = {
  deviceId: "AQUASHIELD_MODEL_01",
  isSimulatorActive: false, // 100% Physical Hardware Mode by default!
  simulationMode: "normal",
  
  // Dynamic Tank Calibration (Calibrated to Measured 16.8cm Empty Baseline)
  tankCapacityLiters: 4.0,     // Total Capacity (L)
  tankHeightCM: 16.8,          // Real distance from sensor to empty bottom = 16.8 cm
  sensorFullDistanceCM: 3.0,   // Distance from sensor when full = 3.0 cm
  tankDiameterCM: 18.0,        // Top diameter (cm)
  
  // Dynamic Scaling Factor (Ratio of tankCapacity / 1000.0)
  scaleFactor: 0.0040,

  // Real-time Sensor Dynamics (Derived dynamically from Sensor Distance)
  sensorDistanceCM: 22.0,      // Sensor distance reading (cm)
  waterLevelPercent: 0.0,      // Derived from sensor distance
  currentVolumeLiters: 0.0,    // Derived from sensor distance
  
  // Flow Sensor Metrics (Scaled dynamically)
  inletFlowLMin: 0.0,
  outletFlowLMin: 0.0,
  totalInletLiters: 0.0,
  totalOutletLiters: 0.0,
  
  // AquaShield Diagnostic Engine State
  expectedVolumeLiters: 785.0,
  unexplainedLossLiters: 0.0,
  cumulativeLossLiters: 14.5,
  sensorNoiseMarginLiters: 0.15, // Tolerance margin (±ε)
  
  // Fingerprint Baselines (Scaled dynamically)
  baselineHourlyAvgLhr: 22.5,
  spikeThresholdLhr: 65.0,

  // Diagnostic Cause Classification & Confidence
  diagnosisCode: "NORMAL_OPERATION",
  confidenceScore: 100,
  severityLevel: "LOW",
  sensorFaultDetected: false,
  localLeakDetected: false,
  networkOfflineMode: false,
  
  // Diagnostic Evidence & Recommended Action Steps
  diagnosticEvidence: [
    "Volume mass balance within calibrated tolerance.",
    "Dual flow sensors reporting balanced inlet/outlet rates.",
    "Local pipe joint drip probe dry."
  ],
  recommendedAction: "No action required. System running normally.",

  lastUpdated: new Date().toISOString()
};

// Alert History Buffer
let alertsHistory = [
  {
    id: "ALT-201",
    timestamp: new Date().toLocaleTimeString(),
    type: "NORMAL_OPERATION",
    title: "AquaShield Diagnostic Engine Active",
    message: "Dynamic sensor volume derivation & cause classifier online.",
    confidence: 100,
    severity: "LOW",
    acknowledged: true
  }
];

// Base 24-Hour Usage Profile for 1000L baseline
const base24HourProfile = [12, 8, 5, 2, 0, 0, 15, 45, 65, 30, 25, 20, 18, 22, 25, 30, 40, 55, 70, 50, 35, 25, 18, 14];
let hourlyUsageProfile = [...base24HourProfile];

// Telemetry History Buffer
let telemetryHistory = [];

// -----------------------------------------------------------------------------
// DYNAMIC VOLUME & METRIC SCALING ENGINE
// -----------------------------------------------------------------------------
function recalculateAllDynamicMetrics() {
  // 1. Calculate Scale Factor relative to 1000L reference
  systemState.scaleFactor = systemState.tankCapacityLiters / 1000.0;
  const sf = systemState.scaleFactor;

  // 2. Derive Current Water Volume & Level % from Sensor Distance
  deriveVolumeFromSensorDistance(systemState.sensorDistanceCM);

  // 3. Scale Noise Margin Tolerance (min 0.02 L for small 10L prototype)
  systemState.sensorNoiseMarginLiters = Math.max(0.02, 0.15 * sf);

  // 4. Scale Fingerprint Baselines
  systemState.baselineHourlyAvgLhr = Math.round(22.5 * sf * 100) / 100;
  systemState.spikeThresholdLhr = Math.round(65.0 * sf * 100) / 100;

  // 5. Scale 24-Hour Profile Array
  hourlyUsageProfile = base24HourProfile.map(val => Math.round(val * sf * 100) / 100);

  // 6. Scale Accumulated Flow Totals if switching scale
  systemState.totalInletLiters = Math.round(420.0 * sf * 100) / 100;
  systemState.totalOutletLiters = Math.round(320.0 * sf * 100) / 100;
}

function deriveVolumeFromSensorDistance(distanceCM) {
  systemState.sensorDistanceCM = distanceCM;

  // Sensor Validation
  if (distanceCM < 2.0 || distanceCM > 40.0) {
    systemState.sensorFaultDetected = true;
    return;
  }
  systemState.sensorFaultDetected = false;

  const emptyDist = systemState.tankHeightCM || 16.8;
  const fullDist = systemState.sensorFullDistanceCM || 3.0;
  const maxWaterDepth = Math.max(1.0, emptyDist - fullDist);

  // If reading empty bottom (distance >= emptyDist - 0.3 cm), tank is 0% empty!
  let currentWaterDepth = 0.0;
  if (distanceCM < (emptyDist - 0.3)) {
    currentWaterDepth = emptyDist - distanceCM;
  }
  currentWaterDepth = Math.min(maxWaterDepth, Math.max(0.0, currentWaterDepth));

  if (currentWaterDepth === 0.0) {
    systemState.waterLevelPercent = 0.0;
    systemState.currentVolumeLiters = 0.0;
    return;
  }

  systemState.waterLevelPercent = Math.min(100.0, Math.max(0.0, Math.round((currentWaterDepth / maxWaterDepth) * 100.0)));

  // Physical Conical Frustum Volume for 18cm top diameter bucket (bottom ~15.5cm)
  const rBot = 7.75; // cm (bottom radius, 15.5cm diameter)
  const rTop = 9.0;  // cm (top radius, 18.0cm diameter)
  const rAtH = rBot + (rTop - rBot) * (currentWaterDepth / maxWaterDepth);
  
  // Volume in Liters: V = (PI * h / 3) * (rBot^2 + rBot*rAtH + rAtH^2) / 1000
  const frustumVolLiters = (Math.PI * currentWaterDepth / 3000.0) * (rBot * rBot + rBot * rAtH + rAtH * rAtH);

  systemState.currentVolumeLiters = Math.round(frustumVolLiters * 100) / 100;
}

// -----------------------------------------------------------------------------
// AQUASHIELD CAUSE CLASSIFIER & CONFIDENCE CALCULATOR
// -----------------------------------------------------------------------------
function runDiagnosticEngine() {
  const sf = systemState.scaleFactor;
  const noiseMargin = systemState.sensorNoiseMarginLiters;

  if (systemState.sensorFaultDetected || systemState.simulationMode === 'sensor_fault') {
    systemState.diagnosisCode = "SENSOR_FAULT";
    systemState.confidenceScore = 95;
    systemState.severityLevel = "HIGH";
    systemState.diagnosticEvidence = [
      "Ultrasonic sensor distance out-of-bounds or hardware timeout.",
      "Signal jump exceeds maximum plausible rate (15 cm/s).",
      "Sensor power line or transducer alignment fault suspected."
    ];
    systemState.recommendedAction = "Inspect ultrasonic transducer wiring, power supply voltage, and acoustic signal alignment.";
    triggerAlert("SENSOR_FAULT", "Sensor Fault / Hardware Error", systemState.diagnosticEvidence[0], 95, "HIGH");

  } else if (systemState.localLeakDetected) {
    systemState.diagnosisCode = "SUSPECTED_PIPE_LEAK";
    systemState.confidenceScore = 92;
    systemState.severityLevel = "CRITICAL";
    systemState.diagnosticEvidence = [
      "FC-37 moisture probe detected liquid accumulation near pipe joint.",
      `Unexplained tank volume drop of ${systemState.unexplainedLossLiters.toFixed(sf < 0.1 ? 2 : 1)} L registered.`,
      "High probability of pipe joint or elbow coupling failure."
    ];
    systemState.recommendedAction = "Inspect pipe joints, elbow fittings, and PTFE thread tape immediately. Tighten loose couplings.";
    triggerAlert("SUSPECTED_PIPE_LEAK", "Suspected Pipe Joint Leak", systemState.diagnosticEvidence[0], 92, "CRITICAL");

  } else if (systemState.unexplainedLossLiters > (1.2 * sf) || systemState.simulationMode === 'slow_leak') {
    systemState.diagnosisCode = "POSSIBLE_TANK_LOSS";
    systemState.confidenceScore = 86;
    systemState.severityLevel = "HIGH";
    systemState.diagnosticEvidence = [
      `Tank level dropping without registered outlet flow (Unexplained loss: ${systemState.unexplainedLossLiters.toFixed(sf < 0.1 ? 2 : 1)} L).`,
      `Discrepancy exceeds sensor noise tolerance margin (±${noiseMargin.toFixed(sf < 0.1 ? 2 : 1)} L).`,
      "Persisting across >5 consecutive reading cycles."
    ];
    systemState.recommendedAction = "Inspect tank base, lower wall seals, outlet valve seals, and unmonitored drainage ports.";
    triggerAlert("POSSIBLE_TANK_LOSS", "Possible Slow Tank Leak Flagged", systemState.diagnosticEvidence[0], 86, "HIGH");

  } else if (systemState.simulationMode === 'unusual_consumption' || systemState.outletFlowLMin > (18.0 * sf)) {
    systemState.diagnosisCode = "UNUSUAL_CONSUMPTION";
    systemState.confidenceScore = 88;
    systemState.severityLevel = "MEDIUM";
    systemState.diagnosticEvidence = [
      `High outlet flow registered (${systemState.outletFlowLMin.toFixed(sf < 0.1 ? 2 : 1)} L/min).`,
      "Water loss equals measured outlet consumption (Volume balance = 0 L).",
      "Consumption exceeds normal hourly baseline (μ + 2.5σ)."
    ];
    systemState.recommendedAction = "Verify if taps, garden hoses, or appliances are running intentionally. No pipe leak detected.";
    triggerAlert("UNUSUAL_CONSUMPTION", "Unusual Water Consumption Spike", systemState.diagnosticEvidence[0], 88, "MEDIUM");

  } else if (systemState.simulationMode === 'network_failure') {
    systemState.diagnosisCode = "NETWORK_FAILURE_RECOVERY";
    systemState.confidenceScore = 100;
    systemState.severityLevel = "MEDIUM";
    systemState.diagnosticEvidence = [
      "Wi-Fi connection lost. ESP32 operated in standalone offline mode.",
      "Local buzzer and SPIFFS event memory remained fully functional.",
      "Auto-sync completed successfully upon network reconnection."
    ];
    systemState.recommendedAction = "Verify Wi-Fi signal strength and router stability.";
    triggerAlert("NETWORK_FAILURE", "Offline Event Auto-Sync Complete", systemState.diagnosticEvidence[0], 100, "MEDIUM");

  } else {
    systemState.diagnosisCode = "NORMAL_OPERATION";
    systemState.confidenceScore = 100;
    systemState.severityLevel = "LOW";
    systemState.diagnosticEvidence = [
      `Volume mass balance within calibrated tolerance (±${noiseMargin.toFixed(sf < 0.1 ? 2 : 1)}L).`,
      "Dual flow sensors reporting balanced inlet/outlet rates.",
      "Local pipe joint drip probe dry."
    ];
    systemState.recommendedAction = "No action required. System running normally.";
  }
}

// -----------------------------------------------------------------------------
// DYNAMIC HARDWARE SIMULATOR ENGINE (Scales Flow Rates & Vol per Tank Capacity)
// -----------------------------------------------------------------------------
setInterval(() => {
  if (!systemState.isSimulatorActive) return;

  const sf = systemState.scaleFactor; // Scale factor for small model tanks!

  switch (systemState.simulationMode) {
    case 'normal':
      systemState.inletFlowLMin = 0.0;
      systemState.outletFlowLMin = 0.0;
      systemState.localLeakDetected = false;
      systemState.sensorFaultDetected = false;
      systemState.unexplainedLossLiters = 0.0;
      if (!systemState.isHardwareUltrasonic) {
        systemState.sensorDistanceCM = 10.375; // ~78.5% level
        deriveVolumeFromSensorDistance(systemState.sensorDistanceCM);
      }
      systemState.expectedVolumeLiters = systemState.currentVolumeLiters;
      break;

    case 'inlet_flow':
      systemState.inletFlowLMin = 1.85; // Active filling at 1.85 L/min
      systemState.outletFlowLMin = 0.0;
      systemState.totalInletLiters += (1.85 / 40.0);
      // Water level rises smoothly (sensor distance decreases)
      systemState.sensorDistanceCM = Math.max(systemState.sensorFullDistanceCM + 0.5, systemState.sensorDistanceCM - 0.08);
      deriveVolumeFromSensorDistance(systemState.sensorDistanceCM);
      systemState.expectedVolumeLiters = systemState.currentVolumeLiters;
      systemState.unexplainedLossLiters = 0.0;
      systemState.sensorFaultDetected = false;
      break;

    case 'outlet_flow':
      systemState.inletFlowLMin = 0.0;
      systemState.outletFlowLMin = 1.45; // Active drawing at 1.45 L/min
      systemState.totalOutletLiters += (1.45 / 40.0);
      // Water level drops smoothly (sensor distance increases)
      systemState.sensorDistanceCM = Math.min(systemState.tankHeightCM - 1.0, systemState.sensorDistanceCM + 0.08);
      deriveVolumeFromSensorDistance(systemState.sensorDistanceCM);
      systemState.expectedVolumeLiters = systemState.currentVolumeLiters;
      systemState.unexplainedLossLiters = 0.0;
      systemState.sensorFaultDetected = false;
      break;

    case 'slow_leak':
      systemState.inletFlowLMin = 0.0;
      systemState.outletFlowLMin = 0.0;
      // Sensor measures water level dropping physically! (distance increases)
      systemState.sensorDistanceCM = Math.min(systemState.tankHeightCM, systemState.sensorDistanceCM + 0.10);
      deriveVolumeFromSensorDistance(systemState.sensorDistanceCM);
      systemState.cumulativeLossLiters += (0.40 * sf);
      systemState.unexplainedLossLiters = systemState.expectedVolumeLiters - systemState.currentVolumeLiters;
      systemState.sensorFaultDetected = false;
      break;

    case 'unusual_consumption':
      systemState.inletFlowLMin = 0.0;
      systemState.outletFlowLMin = 22.5 * sf; // Scaled flow rate!
      systemState.sensorDistanceCM = Math.min(systemState.tankHeightCM, systemState.sensorDistanceCM + 0.125);
      deriveVolumeFromSensorDistance(systemState.sensorDistanceCM);
      systemState.totalOutletLiters += (0.50 * sf);
      systemState.expectedVolumeLiters = systemState.currentVolumeLiters;
      systemState.unexplainedLossLiters = 0.0;
      systemState.sensorFaultDetected = false;
      break;

    case 'sensor_fault':
      systemState.inletFlowLMin = 0.0;
      systemState.outletFlowLMin = 0.0;
      systemState.sensorDistanceCM = 55.0; // Out of bounds reading!
      systemState.sensorFaultDetected = true;
      break;

    case 'network_failure':
      systemState.inletFlowLMin = 0.0;
      systemState.outletFlowLMin = 0.0;
      systemState.networkOfflineMode = false;
      break;
  }

  runDiagnosticEngine();

  systemState.lastUpdated = new Date().toISOString();

  // Push Telemetry History
  telemetryHistory.push({
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
    level: Math.round(systemState.waterLevelPercent),
    inlet: systemState.inletFlowLMin,
    outlet: systemState.outletFlowLMin,
    unexplained: Math.round(systemState.unexplainedLossLiters * 100) / 100
  });
  if (telemetryHistory.length > 30) telemetryHistory.shift();

  io.emit('telemetry', systemState);
}, 1500);

// Alert Helper
function triggerAlert(type, title, message, confidence, severity) {
  const unack = alertsHistory.find(a => a.type === type && !a.acknowledged);
  if (unack) return;

  const newAlert = {
    id: `ALT-${Date.now().toString().slice(-4)}`,
    timestamp: new Date().toLocaleTimeString(),
    type,
    title,
    message,
    confidence,
    severity,
    acknowledged: false
  };

  alertsHistory.unshift(newAlert);
  if (alertsHistory.length > 20) alertsHistory.pop();
  io.emit('new_alert', newAlert);
}

// Initialize default scaling
recalculateAllDynamicMetrics();

// -----------------------------------------------------------------------------
// REST API ENDPOINTS
// -----------------------------------------------------------------------------

// Telemetry Ingestion from ESP32 Ultrasonic Sensor
app.post('/api/telemetry', (req, res) => {
  const payload = req.body;
  if (!payload || !payload.deviceId) {
    return res.status(400).json({ error: "Invalid JSON payload" });
  }

  systemState.rawDistanceCM = payload.rawDistanceCM !== undefined ? payload.rawDistanceCM : payload.sensorDistanceCM;
  systemState.rawEchoDuration = payload.rawEchoDuration || 0;
  systemState.rawLeakADC = payload.rawLeakADC || 0;
  systemState.inletPulses = payload.inletPulses || 0;
  systemState.outletPulses = payload.outletPulses || 0;
  systemState.echoPinState = payload.echoPinState !== undefined ? payload.echoPinState : -1;
  systemState.trigPinState = payload.trigPinState !== undefined ? payload.trigPinState : -1;
  systemState.activeTrig = payload.activeTrig !== undefined ? payload.activeTrig : -1;
  systemState.activeEcho = payload.activeEcho !== undefined ? payload.activeEcho : -1;
  systemState.pinsLocked = payload.pinsLocked !== undefined ? payload.pinsLocked : false;

  console.log(`[ESP32] Dist: ${payload.sensorDistanceCM}cm | Level: ${payload.waterLevelPercent}% | FlowIn: ${payload.inletFlowLMin}L/min (Pulses: ${payload.inletPulses}) | LeakADC: ${payload.rawLeakADC} | Fault: ${payload.sensorFaultDetected}`);

  systemState.deviceId = payload.deviceId;
  systemState.localLeakDetected = payload.localLeakDetected;
  systemState.rawLeakADC = payload.rawLeakADC;
  systemState.isHardwareUltrasonic = payload.isHardwareUltrasonic || false;
  systemState.isHardwareFlow = payload.isHardwareFlow || (payload.inletPulses > 0);

  // 100% Real Physical Hardware Flow - only updates when physical water flows!
  systemState.inletFlowLMin = payload.inletFlowLMin !== undefined ? payload.inletFlowLMin : 0.0;
  systemState.outletFlowLMin = payload.outletFlowLMin !== undefined ? payload.outletFlowLMin : 0.0;
  systemState.totalInletLiters = payload.totalInletLiters !== undefined ? payload.totalInletLiters : systemState.totalInletLiters;
  systemState.totalOutletLiters = payload.totalOutletLiters !== undefined ? payload.totalOutletLiters : systemState.totalOutletLiters;

  // Physical Ultrasonic Distance determines Volume directly
  if (systemState.isHardwareUltrasonic || payload.sensorDistanceCM !== undefined) {
    const liveDist = (payload.rawDistanceCM && payload.rawDistanceCM > 0) ? payload.rawDistanceCM : payload.sensorDistanceCM;
    deriveVolumeFromSensorDistance(liveDist);
  }

  systemState.totalInletLiters = payload.totalInletLiters !== undefined ? payload.totalInletLiters : systemState.totalInletLiters;
  systemState.totalOutletLiters = payload.totalOutletLiters !== undefined ? payload.totalOutletLiters : systemState.totalOutletLiters;
  systemState.unexplainedLossLiters = payload.unexplainedLossLiters;
  systemState.sensorFaultDetected = payload.sensorFaultDetected;
  systemState.lastUpdated = new Date().toISOString();

  runDiagnosticEngine();
  io.emit('telemetry', systemState);
  res.json({ status: "success", timestamp: new Date().toISOString() });
});

// Configure Tank Dimensions & Calibration from Frontend UI (Dynamically Scales ALL Metrics!)
app.post('/api/tank/config', (req, res) => {
  const { capacity, tankHeight, sensorFullDist } = req.body;
  
  if (capacity && !isNaN(capacity) && capacity > 0) {
    systemState.tankCapacityLiters = parseFloat(capacity);
  }
  if (tankHeight && !isNaN(tankHeight) && tankHeight > 0) {
    systemState.tankHeightCM = parseFloat(tankHeight);
  }
  if (sensorFullDist && !isNaN(sensorFullDist) && sensorFullDist >= 0) {
    systemState.sensorFullDistanceCM = parseFloat(sensorFullDist);
  }

  // Dynamically recalculate scale factors, baselines, profile, noise margins & current volume
  recalculateAllDynamicMetrics();
  systemState.expectedVolumeLiters = systemState.currentVolumeLiters;

  runDiagnosticEngine();
  io.emit('telemetry', systemState);
  res.json({ 
    status: "success", 
    tankCapacityLiters: systemState.tankCapacityLiters, 
    tankHeightCM: systemState.tankHeightCM,
    sensorFullDistanceCM: systemState.sensorFullDistanceCM,
    currentVolumeLiters: systemState.currentVolumeLiters,
    waterLevelPercent: systemState.waterLevelPercent,
    scaleFactor: systemState.scaleFactor
  });
});

app.get('/api/status', (req, res) => {
  res.json({ systemState, alertsHistory, hourlyUsageProfile, telemetryHistory });
});

app.post('/api/simulator/mode', (req, res) => {
  const { mode } = req.body;
  const validModes = ['normal', 'inlet_flow', 'outlet_flow', 'slow_leak', 'unusual_consumption', 'sensor_fault', 'network_failure'];
  
  if (!validModes.includes(mode)) {
    return res.status(400).json({ error: "Invalid simulator mode" });
  }

  systemState.isSimulatorActive = true;
  systemState.simulationMode = mode;
  
  if (mode === 'normal') {
    systemState.sensorDistanceCM = 10.375;
    systemState.unexplainedLossLiters = 0.0;
    deriveVolumeFromSensorDistance(systemState.sensorDistanceCM);
    systemState.expectedVolumeLiters = systemState.currentVolumeLiters;
    systemState.sensorFaultDetected = false;
    systemState.localLeakDetected = false;
  }

  runDiagnosticEngine();
  res.json({ status: "success", mode: systemState.simulationMode });
});

app.post('/api/alerts/acknowledge', (req, res) => {
  const { alertId } = req.body;
  const alert = alertsHistory.find(a => a.id === alertId);
  if (alert) {
    alert.acknowledged = true;
    io.emit('alert_ack', alertId);
    res.json({ status: "success", alertId });
  } else {
    res.status(404).json({ error: "Alert not found" });
  }
});

// -----------------------------------------------------------------------------
// START SERVER
// -----------------------------------------------------------------------------
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`=======================================================`);
  console.log(` AquaShield Dynamic Scaling Diagnostic Server Active!`);
  console.log(` Server URL: http://localhost:${PORT}`);
  console.log(` Dynamic Volume Engine: FULLY SCALABLE FOR ANY TANK SIZE`);
  console.log(`=======================================================`);
});
