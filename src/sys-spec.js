/**
 * Real hardware spec of this computer (main process). Browsers cap navigator.deviceMemory at
 * 8 GB and hide VRAM, so the studio asks the OS instead:
 *   RAM  : os.totalmem() / os.freemem()            (exact)
 *   CPU  : os.cpus()                               (model + logical threads)
 *   GPU  : Windows display-adapter registry keys    (HardwareInformation.qwMemorySize = real VRAM,
 *          the WMI AdapterRAM field is a 32-bit value capped at 4 GB)
 *          fallback: Win32_VideoController, then Electron's app.getGPUInfo().
 */
const os = require('os');
const { execFile } = require('child_process');

const GPU_SCRIPT = [
  "$ErrorActionPreference = 'SilentlyContinue'",
  "$k = 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*'",
  '$reg = @(Get-ItemProperty $k | Where-Object { $_.DriverDesc } | ForEach-Object { [pscustomobject]@{ name = $_.DriverDesc; qw = $_."HardwareInformation.qwMemorySize"; ms = $_."HardwareInformation.MemorySize"; driver = $_.DriverVersion } })',
  '$wmi = @(Get-CimInstance Win32_VideoController | ForEach-Object { [pscustomobject]@{ name = $_.Name; ram = $_.AdapterRAM; driver = $_.DriverVersion } })',
  '[pscustomobject]@{ reg = $reg; wmi = $wmi } | ConvertTo-Json -Compress -Depth 4'
].join('; ');

/** HardwareInformation.MemorySize is a DWORD on some drivers and a little-endian REG_BINARY on others. */
function bytesOf(v) {
  if (typeof v === 'number' && v > 0) return v;
  if (Array.isArray(v) && v.length >= 4) return ((v[0] | (v[1] << 8) | (v[2] << 16)) >>> 0) + v[3] * 16777216;
  return 0;
}
const isIntegrated = (name) => /intel\(r\) (uhd|hd|iris)|intel.*graphics|radeon\(tm\) graphics|vega \d+ graphics|microsoft basic|virtual|parsec|meta virtual/i.test(name || '');

function parseGpus(json) {
  let data = null;
  try { data = JSON.parse(json); } catch (_) { return []; }
  const asArr = (x) => (Array.isArray(x) ? x : x ? [x] : []);
  const byName = new Map();
  asArr(data && data.reg).forEach((g) => {
    if (!g || !g.name) return;
    const vram = bytesOf(g.qw) || bytesOf(g.ms);
    byName.set(g.name, { name: g.name, vramBytes: vram, driver: g.driver || '', source: 'registry' });
  });
  asArr(data && data.wmi).forEach((g) => {
    if (!g || !g.name) return;
    const prev = byName.get(g.name);
    if (prev) { if (!prev.vramBytes) prev.vramBytes = bytesOf(g.ram); return; }
    byName.set(g.name, { name: g.name, vramBytes: bytesOf(g.ram), driver: g.driver || '', source: 'wmi' });
  });
  return [...byName.values()]
    .map((g) => ({ ...g, vramGb: Math.round((g.vramBytes / 1073741824) * 10) / 10, integrated: isIntegrated(g.name) }))
    .sort((a, b) => (a.integrated - b.integrated) || (b.vramBytes - a.vramBytes));
}

function queryWindowsGpus(timeoutMs = 10000) {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') { resolve([]); return; }
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', GPU_SCRIPT],
      { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 },
      (err, stdout) => resolve(err ? [] : parseGpus(String(stdout || '').trim())));
  });
}

let cached = null;
/**
 * @param {{ getGPUInfo?: Function }} [electronApp] used only when the OS query returns nothing
 */
async function getSystemSpec(electronApp, { refresh = false } = {}) {
  if (cached && !refresh) return { ...cached, freeRamGb: Math.round((os.freemem() / 1073741824) * 10) / 10 };
  const cpus = os.cpus() || [];
  let gpus = await queryWindowsGpus();
  if (!gpus.length && electronApp && typeof electronApp.getGPUInfo === 'function') {
    try {
      const info = await electronApp.getGPUInfo('basic');
      gpus = (info.gpuDevice || []).map((d) => ({ name: d.deviceString || `GPU ${d.vendorId}:${d.deviceId}`, vramBytes: 0, vramGb: 0, driver: d.driverVersion || '', integrated: false, source: 'electron' }));
    } catch (_) { /* no GPU info */ }
  }
  const primary = gpus.find((g) => !g.integrated) || gpus[0] || null;
  cached = {
    ok: true,
    platform: process.platform,
    ramBytes: os.totalmem(),
    ramGb: Math.round((os.totalmem() / 1073741824) * 10) / 10,
    cpuModel: (cpus[0] && cpus[0].model || '').replace(/\s+/g, ' ').trim(),
    cpuShort: (cpus[0] && cpus[0].model || '').replace(/\((R|TM)\)/gi, '').replace(/\s+CPU\b.*$/i, '').replace(/\s+@.*$/, '').replace(/\s+/g, ' ').trim(),
    cpuThreads: cpus.length,
    gpus,
    gpuName: primary ? primary.name : '',
    vramGb: primary ? primary.vramGb : 0,
    discreteGpu: !!(primary && !primary.integrated)
  };
  return { ...cached, freeRamGb: Math.round((os.freemem() / 1073741824) * 10) / 10 };
}

module.exports = { getSystemSpec, parseGpus, bytesOf, isIntegrated };
