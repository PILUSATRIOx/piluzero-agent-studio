"""Windows integration for the CLI (ctypes only): real user folders (also when they are redirected to
OneDrive), the Recycle Bin, and DPAPI encryption for a stored API key. Other platforms get the
closest plain equivalent."""
from __future__ import annotations

import base64
import getpass
import os
import sys
import uuid

IS_WIN = sys.platform == 'win32'

if IS_WIN:
    import ctypes
    from ctypes import wintypes

    class _GUID(ctypes.Structure):
        _fields_ = [('Data1', wintypes.DWORD), ('Data2', wintypes.WORD), ('Data3', wintypes.WORD), ('Data4', ctypes.c_ubyte * 8)]

    class _BLOB(ctypes.Structure):
        _fields_ = [('cbData', wintypes.DWORD), ('pbData', ctypes.POINTER(ctypes.c_char))]

    class _SHFILEOPSTRUCTW(ctypes.Structure):
        _fields_ = [('hwnd', wintypes.HWND), ('wFunc', wintypes.UINT), ('pFrom', wintypes.LPCWSTR), ('pTo', wintypes.LPCWSTR),
                    ('fFlags', ctypes.c_ushort), ('fAnyOperationsAborted', wintypes.BOOL), ('hNameMappings', ctypes.c_void_p),
                    ('lpszProgressTitle', wintypes.LPCWSTR)]

_FOLDER_IDS = {
    'desktop': 'B4BFCC3A-DB2C-424C-B029-7FE99A87C641',
    'documents': 'FDD39AD0-238F-46AF-ADB4-6C85480369C7',
    'downloads': '374DE290-123F-4565-9164-39C4925E467B',
    'pictures': '33E28130-4E1E-4676-835A-98395C3BC3BB',
    'music': '4BD8D571-6D19-48D3-BE97-422220080E43',
    'videos': '18989B1D-99B5-455B-841C-AB7C74E4DDFC',
}


def home_dir() -> str:
    return os.path.expanduser('~')


def known_folder(name: str) -> str:
    """Desktop / Documents / Downloads ... as Windows reports them (Electron's app.getPath)."""
    if IS_WIN and name in _FOLDER_IDS:
        try:
            guid = _GUID.from_buffer_copy(uuid.UUID(_FOLDER_IDS[name]).bytes_le)
            out = ctypes.c_wchar_p()
            shell32 = ctypes.windll.shell32
            shell32.SHGetKnownFolderPath.argtypes = [ctypes.POINTER(_GUID), wintypes.DWORD, wintypes.HANDLE, ctypes.POINTER(ctypes.c_wchar_p)]
            if shell32.SHGetKnownFolderPath(ctypes.byref(guid), 0, None, ctypes.byref(out)) == 0:
                path = out.value
                ctypes.windll.ole32.CoTaskMemFree(out)
                if path:
                    return path
        except Exception:
            pass
    return os.path.join(home_dir(), name.capitalize())


def user_paths(workspace: str) -> dict:
    out = {'workspace': workspace, 'home': home_dir()}
    for k in ('desktop', 'documents', 'downloads', 'pictures', 'music', 'videos'):
        out[k] = known_folder(k)
    return out


def list_drives() -> list:
    if not IS_WIN:
        return ['/']
    return [d for d in (chr(c) + ':\\' for c in range(67, 91)) if os.path.exists(d)]


def user_name() -> str:
    try:
        return getpass.getuser()
    except Exception:
        return ''


def app_data_dir() -> str:
    """Electron's userData for PILUSZERO (%APPDATA%\\PILUZERO): memory and checkpoints are shared
    between the desktop app and the CLI."""
    if IS_WIN:
        base = os.environ.get('APPDATA') or os.path.join(home_dir(), 'AppData', 'Roaming')
    elif sys.platform == 'darwin':
        base = os.path.join(home_dir(), 'Library', 'Application Support')
    else:
        base = os.environ.get('XDG_CONFIG_HOME') or os.path.join(home_dir(), '.config')
    return os.path.join(base, 'PILUZERO')


def move_to_trash(path: str) -> None:
    """Recycle Bin (asks Windows to warn before a permanent delete if the drive has no Recycle Bin)."""
    if not IS_WIN:
        raise OSError('Recycle Bin hanya tersedia di Windows pada PILUSZERO CLI.')
    FO_DELETE = 3
    FOF_SILENT, FOF_NOCONFIRMATION, FOF_ALLOWUNDO, FOF_NOERRORUI, FOF_WANTNUKEWARNING = 0x4, 0x10, 0x40, 0x400, 0x4000
    op = _SHFILEOPSTRUCTW()
    op.hwnd = None
    op.wFunc = FO_DELETE
    op.pFrom = os.path.abspath(path) + '\0'  # ctypes adds the second terminating NUL
    op.pTo = None
    op.fFlags = FOF_SILENT | FOF_NOCONFIRMATION | FOF_ALLOWUNDO | FOF_NOERRORUI | FOF_WANTNUKEWARNING
    shell32 = ctypes.windll.shell32
    shell32.SHFileOperationW.argtypes = [ctypes.POINTER(_SHFILEOPSTRUCTW)]
    rc = shell32.SHFileOperationW(ctypes.byref(op))
    if rc != 0:
        raise OSError(f'Gagal memindahkan ke Recycle Bin (kode {rc:#x}).')
    if op.fAnyOperationsAborted:
        raise OSError('Pemindahan ke Recycle Bin dibatalkan.')


def protect(secret: str) -> str:
    """Encrypts for the current Windows user (DPAPI). Returns 'dpapi:<base64>'."""
    if not IS_WIN:
        raise OSError('Penyimpanan key terenkripsi hanya tersedia di Windows; pakai variabel lingkungan PILUZERO_API_KEY.')
    data = secret.encode('utf-8')
    buf = ctypes.create_string_buffer(data, len(data))
    blob_in = _BLOB(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
    blob_out = _BLOB()
    crypt32 = ctypes.windll.crypt32
    if not crypt32.CryptProtectData(ctypes.byref(blob_in), 'PILUZERO', None, None, None, 0x1, ctypes.byref(blob_out)):
        raise OSError('DPAPI gagal mengenkripsi key.')
    try:
        enc = ctypes.string_at(blob_out.pbData, blob_out.cbData)
    finally:
        ctypes.windll.kernel32.LocalFree(blob_out.pbData)
    return 'dpapi:' + base64.b64encode(enc).decode('ascii')


def unprotect(value: str) -> str:
    if not value.startswith('dpapi:') or not IS_WIN:
        raise OSError('Format key tersimpan tidak dikenal.')
    data = base64.b64decode(value[6:])
    buf = ctypes.create_string_buffer(data, len(data))
    blob_in = _BLOB(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_char)))
    blob_out = _BLOB()
    crypt32 = ctypes.windll.crypt32
    if not crypt32.CryptUnprotectData(ctypes.byref(blob_in), None, None, None, None, 0x1, ctypes.byref(blob_out)):
        raise OSError('Key tersimpan tidak bisa dibuka (dibuat oleh user Windows lain?). Simpan ulang dengan: piluzero config key')
    try:
        return ctypes.string_at(blob_out.pbData, blob_out.cbData).decode('utf-8')
    finally:
        ctypes.windll.kernel32.LocalFree(blob_out.pbData)
