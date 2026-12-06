"""Certificate verification by Windows itself (CryptoAPI), the verifier Electron/Chromium use.

OpenSSL only sees the root certificates already present in the Windows store. Windows downloads
missing roots on demand (Automatic Root Certificates Update), so a site that works in the desktop
window can fail in plain Python with "unable to get local issuer certificate". When that happens,
the chain the server sent is handed to Windows: it builds the chain (fetching the root if needed)
and applies the SSL policy, including the host name check. Nothing is trusted that Windows rejects.
"""
from __future__ import annotations

import sys

IS_WIN = sys.platform == 'win32'

# OpenSSL verify codes meaning "the anchor of this chain is not known locally".
UNKNOWN_ISSUER_CODES = (2, 19, 20)

if IS_WIN:
    import ctypes
    from ctypes import POINTER, Structure, byref, c_char_p, c_void_p, c_wchar_p, sizeof
    from ctypes.wintypes import BOOL, DWORD, LONG

    _X509 = 0x00000001 | 0x00010000  # X509_ASN_ENCODING | PKCS_7_ASN_ENCODING
    _STORE_PROV_MEMORY = 2
    _ADD_USE_EXISTING = 2
    _POLICY_SSL = 4
    _AUTHTYPE_SERVER = 2
    _USAGE_MATCH_TYPE_AND = 0
    _SERVER_AUTH = b'1.3.6.1.5.5.7.3.1'

    class _CERT_CONTEXT(Structure):
        _fields_ = [('dwCertEncodingType', DWORD), ('pbCertEncoded', c_void_p), ('cbCertEncoded', DWORD),
                    ('pCertInfo', c_void_p), ('hCertStore', c_void_p)]

    class _ENHKEY_USAGE(Structure):
        _fields_ = [('cUsageIdentifier', DWORD), ('rgpszUsageIdentifier', POINTER(c_char_p))]

    class _USAGE_MATCH(Structure):
        _fields_ = [('dwType', DWORD), ('Usage', _ENHKEY_USAGE)]

    class _CHAIN_PARA(Structure):
        _fields_ = [('cbSize', DWORD), ('RequestedUsage', _USAGE_MATCH)]

    class _SSL_EXTRA_POLICY_PARA(Structure):
        _fields_ = [('cbSize', DWORD), ('dwAuthType', DWORD), ('fdwChecks', DWORD), ('pwszServerName', c_wchar_p)]

    class _POLICY_PARA(Structure):
        _fields_ = [('cbSize', DWORD), ('dwFlags', DWORD), ('pvExtraPolicyPara', c_void_p)]

    class _POLICY_STATUS(Structure):
        _fields_ = [('cbSize', DWORD), ('dwError', DWORD), ('lChainIndex', LONG), ('lElementIndex', LONG),
                    ('pvExtraPolicyStatus', c_void_p)]

    _crypt32 = ctypes.WinDLL('crypt32', use_last_error=True)
    _CertOpenStore = _crypt32.CertOpenStore
    _CertOpenStore.argtypes = [c_void_p, DWORD, c_void_p, DWORD, c_void_p]
    _CertOpenStore.restype = c_void_p
    _CertCloseStore = _crypt32.CertCloseStore
    _CertCloseStore.argtypes = [c_void_p, DWORD]
    _CertCloseStore.restype = BOOL
    _CertAdd = _crypt32.CertAddEncodedCertificateToStore
    _CertAdd.argtypes = [c_void_p, DWORD, c_char_p, DWORD, DWORD, POINTER(POINTER(_CERT_CONTEXT))]
    _CertAdd.restype = BOOL
    _CertFreeContext = _crypt32.CertFreeCertificateContext
    _CertFreeContext.argtypes = [POINTER(_CERT_CONTEXT)]
    _CertFreeContext.restype = BOOL
    _CertGetChain = _crypt32.CertGetCertificateChain
    _CertGetChain.argtypes = [c_void_p, POINTER(_CERT_CONTEXT), c_void_p, c_void_p, POINTER(_CHAIN_PARA), DWORD, c_void_p, POINTER(c_void_p)]
    _CertGetChain.restype = BOOL
    _CertFreeChain = _crypt32.CertFreeCertificateChain
    _CertFreeChain.argtypes = [c_void_p]
    _CertFreeChain.restype = None
    _CertVerifyPolicy = _crypt32.CertVerifyCertificateChainPolicy
    _CertVerifyPolicy.argtypes = [c_void_p, c_void_p, POINTER(_POLICY_PARA), POINTER(_POLICY_STATUS)]
    _CertVerifyPolicy.restype = BOOL


def verify_chain(chain: list, server_name: str) -> tuple[bool, str]:
    """chain: DER certificates as sent by the server (leaf first). Returns (trusted, reason)."""
    if not IS_WIN:
        return False, 'verifikasi Windows tidak tersedia di sistem ini'
    if not chain:
        return False, 'server tidak mengirim sertifikat'
    store = _CertOpenStore(_STORE_PROV_MEMORY, 0, None, 0, None)
    if not store:
        return False, f'CertOpenStore gagal ({ctypes.get_last_error()})'
    leaf = POINTER(_CERT_CONTEXT)()
    chain_ctx = c_void_p()
    try:
        for i, der in enumerate(chain):
            out = byref(leaf) if i == 0 else None
            if not _CertAdd(store, _X509, der, len(der), _ADD_USE_EXISTING, out):
                return False, f'sertifikat ke-{i + 1} tidak valid ({ctypes.get_last_error()})'
        oids = (c_char_p * 1)(_SERVER_AUTH)
        para = _CHAIN_PARA(cbSize=sizeof(_CHAIN_PARA),
                           RequestedUsage=_USAGE_MATCH(dwType=_USAGE_MATCH_TYPE_AND, Usage=_ENHKEY_USAGE(1, oids)))
        if not _CertGetChain(None, leaf, None, store, byref(para), 0, None, byref(chain_ctx)):
            return False, f'CertGetCertificateChain gagal ({ctypes.get_last_error()})'
        extra = _SSL_EXTRA_POLICY_PARA(cbSize=sizeof(_SSL_EXTRA_POLICY_PARA), dwAuthType=_AUTHTYPE_SERVER, fdwChecks=0,
                                       pwszServerName=server_name)
        ppara = _POLICY_PARA(cbSize=sizeof(_POLICY_PARA), dwFlags=0, pvExtraPolicyPara=ctypes.cast(byref(extra), c_void_p))
        status = _POLICY_STATUS(cbSize=sizeof(_POLICY_STATUS))
        if not _CertVerifyPolicy(_POLICY_SSL, chain_ctx, byref(ppara), byref(status)):
            return False, f'CertVerifyCertificateChainPolicy gagal ({ctypes.get_last_error()})'
        if status.dwError:
            return False, f'Windows menolak sertifikat (0x{status.dwError:08X})'
        return True, 'ok'
    finally:
        if chain_ctx:
            _CertFreeChain(chain_ctx)
        if leaf:
            _CertFreeContext(leaf)
        _CertCloseStore(store, 0)
