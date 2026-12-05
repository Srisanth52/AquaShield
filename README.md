# AquaShield: Intelligent Water Loss Diagnosis & Telemetry System

[![UN SDG 6](https://img.shields.io/badge/UN%20SDG-6%3A%20Clean%20Water-0077b6.svg)](https://sdgs.un.org/goals/goal6)
[![Platform](https://img.shields.io/badge/Hardware-ESP32%20DevKit%20V1-blue.svg)](https://www.espressif.com/)
[![Backend](https://img.shields.io/badge/Backend-Node.js%20%7C%20Express%20%7C%20Socket.IO-green.svg)](https://nodejs.org/)
[![Frontend](https://img.shields.io/badge/Frontend-TailwindCSS%20%7C%20Chart.js-teal.svg)](https://tailwindcss.com/)
[![License](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

AquaShield is an end-to-end IoT smart water telemetry and non-revenue water (NRW) loss detection platform. Designed for residential, community, and commercial water distribution setups, it combines physical ultrasonic level measurement, dual-point flow mass balancing, acoustic alert dispatching, and a real-time web monitoring dashboard.

---

## 🎯 Sustainable Development Goal (SDG) Alignment

AquaShield directly targets **United Nations Sustainable Development Goal 6: Clean Water and Sanitation**, with primary emphasis on:
- **Target 6.4:** Substantially increase water-use efficiency across all sectors, ensure sustainable withdrawals, and reduce the number of people suffering from water scarcity.
- **Target 6.b:** Support and strengthen local community participation in water and sanitation management.

---

## 🏗️ System Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    PHYSICAL SENSOR LAYER                    │
│  [HC-SR04 Level]  [YF-S201 Inlet]  [YF-S201 Outlet] [FC-37] │
└──────────────────────────────┬──────────────────────────────┘
                               │
                               ▼
┌─────────────────────────────────────────────────────────────┐
│                   ESP32 MICROCONTROLLER                     │
│  - Interrupt Pulse Accumulation (Inlet & Outlet)             │
│  - Microsecond Acoustic Timing & Noise Filtering             │
│  - Local Alarm Output (Buzzer & Indicator LEDs)             │
│  - Wi-Fi HTTP Client Telemetry Streaming                    │
└──────────────────────────────┬──────────────────────────────┘
                               │ HTTP POST JSON (Wi-Fi)
                               ▼
┌─────────────────────────────────────────────────────────────┐
│                  NODE.JS / EXPRESS BACKEND                  │
│  - Real-Time Dynamic Mass Balance Engine                    │
│  - Conical Frustum Water Volume Transformation              │
│  - Anomaly Classifier & Multi-tier Alert Dispatcher         │
│  - Socket.IO Low-latency Broadcast                         │
└──────────────────────────────┬──────────────────────────────┘
                               │ WebSockets (Full Duplex)
                               ▼
┌─────────────────────────────────────────────────────────────┐
│                  RESPONSIVE WEB DASHBOARD                   │
│  - Live Level Gauge & Geometric Volume Display              │
│  - Dynamic Flow Meters & Pulse Metrics                      │
│  - Historical Consumption & Telemetry Waveforms             │
│  - Active Alert Console & Acknowledgment Controls           │
└─────────────────────────────────────────────────────────────┘
```

---

## 📁 Repository Structure

```
AquaShield/
├── backend/
│   ├── package.json         # Node.js dependencies (express, socket.io, cors)
│   ├── package-lock.json    # Dependency lockfile
│   └── server.js            # Express REST API, Socket.IO server & diagnostic engine
├── firmware/
│   └── aquashield_esp32/
│       └── aquashield_esp32.ino # Production C++/Arduino firmware for ESP32 DevKit V1
├── frontend/
│   ├── index.html           # Real-time telemetry dashboard (Tailwind CSS, Lucide Icons)
│   ├── app.js               # WebSockets client, Chart.js analytics & UI state manager
│   └── style.css            # Custom dashboard animations and styles
├── .gitignore               # Git exclusion rules for node_modules, build caches, and logs
└── README.md                # Comprehensive project documentation
```

---

## 🛠️ Hardware Bill of Materials (BOM) & Pin Connections

| Component | ESP32 GPIO Pin | Description / Wiring Requirement |
| :--- | :--- | :--- |
| **ESP32 DevKit V1** | — | Core 32-bit dual-core Wi-Fi & Bluetooth microcontroller. Powered via Micro-USB (5V). |
| **YF-S201 Flow Sensor (Inlet)** | `GPIO 25` | Hardware interrupt pin. 5V VCC, GND, Signal stepped to 3.3V via voltage divider. |
| **YF-S201 Flow Sensor (Outlet)** | `GPIO 26` | Hardware interrupt pin. 5V VCC, GND, Signal stepped to 3.3V via voltage divider. |
| **HC-SR04 Ultrasonic Sensor** | Trig: `GPIO 18`<br>Echo: `GPIO 19` | Water level distance sensing. Echo stepped to 3.3V via 10kΩ/20kΩ resistor divider. |
| **FC-37 Moisture / Drip Sensor** | `GPIO 34` | Analog input (AO). Detects physical drips at vulnerable pipe joints and fittings. |
| **Active 5V Buzzer** | `GPIO 23` | High-frequency acoustic alarm for critical loss and leak detection. |
| **Status LEDs** | Red: `GPIO 2`<br>Green: `GPIO 4` | Red indicates active alarm / anomaly; Green indicates nominal operating status. |

---

## 📐 Mathematical & Diagnostic Formulations

### 1. Conical Frustum Water Volume Calculation
For buckets and tanks with tapered sidewalls, the volume is computed using the conical frustum formula:

$$V = \frac{1}{3} \pi h \left( R^2 + R \cdot r + r^2 \right)$$

Where:
- $h = \text{Empty Baseline Distance} - d_{\text{measured}}$ (Height of water column)
- $r = \text{Radius at bottom}$
- $R = \text{Radius at water surface} = r + \left(\frac{h}{\text{Total Height}}\right)(R_{\text{top}} - r)$

### 2. Dual-Flow Mass Balance Equation
At every reading cycle, the expected volume is compared against the actual measured tank volume:

$$V_{\text{expected}} = V_{\text{previous}} + \Delta V_{\text{in}} - \Delta V_{\text{out}}$$

$$\Delta V_{\text{in}} = \frac{\text{Pulses}_{\text{in}}}{450}, \quad \Delta V_{\text{out}} = \frac{\text{Pulses}_{\text{out}}}{450}$$

### 3. Unexplained Loss & Diagnostic Classification
$$V_{\text{unexplained}} = V_{\text{expected}} - V_{\text{actual}}$$

- **Nominal Operation:** $|V_{\text{unexplained}}| \le \varepsilon_{\text{margin}}$ (within sensor noise margin).
- **Pipe Joint Leak:** `FC-37 AO < 2800` $\rightarrow$ Physical water presence detected.
- **Hidden Tank / Seepage Loss:** $V_{\text{unexplained}} > \varepsilon_{\text{margin}}$ persisting across $\ge 5$ cycles with zero registered outlet flow.
- **Sensor Fault / Echo Timeout:** Distance reading $= 0\text{ cm}$ or duration timeout $\rightarrow$ Sensor disconnection alert.

---

## 🚀 Getting Started

### Prerequisites
- [Node.js](https://nodejs.org/) (v18.0.0 or higher)
- [Arduino IDE](https://www.arduino.cc/en/software) or [Arduino CLI](https://arduino.github.io/arduino-cli/)
- ESP32 Board Package installed (`esp32` by Espressif Systems)
- Required Arduino library: `ArduinoJson` (v6 or higher)

---

### Step 1: Clone the Repository
```bash
git clone https://github.com/<your-username>/AquaShield.git
cd AquaShield
```

---

### Step 2: Install Backend Dependencies & Start Server
```bash
cd backend
npm install
npm start
```
The server will start on port `3000`:
```
=======================================================
 AquaShield Dynamic Scaling Diagnostic Server Active!
 Server URL: http://localhost:3000
 Dynamic Volume Engine: FULLY SCALABLE FOR ANY TANK SIZE
=======================================================
```

---

### Step 3: Configure and Flash ESP32 Firmware
1. Open `firmware/aquashield_esp32/aquashield_esp32.ino` in Arduino IDE.
2. Update the Wi-Fi credentials and your computer's local IP address:
   ```cpp
   const char* WIFI_SSID     = "YOUR_WIFI_SSID";
   const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
   const char* SERVER_URL    = "http://<YOUR_LAPTOP_IP>:3000/api/telemetry";
   ```
3. Connect your ESP32 via Micro-USB, select board **DOIT ESP32 DEVKIT V1**, select your COM port, and click **Upload**.

---

### Step 4: Open the Live Dashboard
Open your web browser and navigate to:
```
http://localhost:3000
```
The dashboard automatically connects via WebSockets to stream live water levels, inlet/outlet flow meters, diagnostic alerts, and historical telemetry trends.

---

## 📡 REST API Reference

| Endpoint | Method | Description | Sample Payload |
| :--- | :--- | :--- | :--- |
| `/api/telemetry` | `POST` | Ingests real-time sensor metrics from ESP32. | `{"deviceId":"ESP32_AQUASHIELD","sensorDistanceCM":12.5,"inletFlowLMin":0.0,"outletFlowLMin":0.0,"rawLeakADC":4095}` |
| `/api/status` | `GET` | Returns complete current system state, active alerts, and telemetry history. | — |
| `/api/tank/config` | `POST` | Dynamically updates tank geometry and re-calibrates volume metrics. | `{"capacity":4.0,"tankHeight":16.8,"sensorFullDist":3.0}` |
| `/api/alerts/acknowledge` | `POST` | Acknowledges an active diagnostic alert by ID. | `{"alertId":"ALT_1729358400000"}` |

---

## 📄 License
This project is open-source and available under the [MIT License](LICENSE).
