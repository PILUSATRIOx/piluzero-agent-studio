"""CLI configuration: %APPDATA%\\PILUZERO\\core-config.json (never inside a project folder).

The API key is never written in plain text: it is either read from the environment
(PILUZERO_API_KEY) or stored encrypted for the current Windows user (DPAPI) by `piluzero config key`.
"""
from __future__ import annotations

import json
import os

from . import winapi
from .llm import normalize_chat_url

DEFAULTS = {
    'endpoint': 'http://localhost:20128/v1',
    'model': '',
    'fallbackChain': '',
    'protocol': 'openai',
    'temperature': 0.7,
    'topP': 0.9,
    'maxTokens': 4096,
    'streaming': True,
    'mode': 'auto',
    'fileSystem': True,
    'externalBrowser': True,
    'deviceControl': True,
    'language': 'auto',  # CLI screen language: auto (from Windows) | id | en
}
ENV = {'endpoint': 'PILUZERO_ENDPOINT', 'model': 'PILUZERO_MODEL', 'fallbackChain': 'PILUZERO_FALLBACK', 'mode': 'PILUZERO_MODE',
       'language': 'PILUZERO_LANG'}


def config_path() -> str:
    return os.path.join(winapi.app_data_dir(), 'core-config.json')


def load_raw() -> dict:
    try:
        with open(config_path(), encoding='utf-8') as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def save_raw(data: dict):
    os.makedirs(os.path.dirname(config_path()), exist_ok=True)
    tmp = config_path() + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
    os.replace(tmp, config_path())


def coerce(key: str, value: str):
    base = DEFAULTS.get(key)
    if isinstance(base, bool):
        v = str(value).strip().lower()
        if v in ('1', 'true', 'ya', 'yes', 'on'):
            return True
        if v in ('0', 'false', 'tidak', 'no', 'off'):
            return False
        raise ValueError(f'{key} harus true/false')
    if isinstance(base, int) and not isinstance(base, bool):
        return int(value)
    if isinstance(base, float):
        return float(value)
    if key == 'mode' and value not in ('ask', 'auto', 'turbo'):
        raise ValueError('mode harus ask, auto, atau turbo')
    if key == 'language' and value not in ('auto', 'id', 'en'):
        raise ValueError('language harus auto, id, atau en (language must be auto, id or en)')
    if key == 'protocol' and value not in ('openai', 'anthropic'):
        raise ValueError('protocol harus openai atau anthropic')
    return value


def load() -> dict:
    cfg = dict(DEFAULTS)
    raw = load_raw()
    cfg.update({k: v for k, v in raw.items() if k in DEFAULTS})
    for k, env in ENV.items():
        if os.environ.get(env):
            cfg[k] = os.environ[env]
    cfg['apiKeyStored'] = bool(raw.get('apiKey'))
    return cfg


def api_key() -> str:
    env = os.environ.get('PILUZERO_API_KEY')
    if env:
        return env.strip()
    stored = load_raw().get('apiKey')
    if stored:
        return winapi.unprotect(stored)
    return ''


def set_api_key(key: str):
    raw = load_raw()
    if key:
        raw['apiKey'] = winapi.protect(key)
    else:
        raw.pop('apiKey', None)
    save_raw(raw)


def conn_from(cfg: dict, key: str) -> dict:
    """The connection settings in the same shape the desktop sends."""
    return {'url': normalize_chat_url(cfg['endpoint']), 'protocol': cfg['protocol'], 'apiKey': key, 'model': cfg['model'],
            'fallbackChain': cfg['fallbackChain'], 'temperature': cfg['temperature'], 'topP': cfg['topP'], 'maxTokens': cfg['maxTokens'],
            'streaming': cfg['streaming']}
