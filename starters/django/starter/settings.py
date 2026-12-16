import os
from pathlib import Path
from urllib.parse import urlsplit

from django.core.exceptions import ImproperlyConfigured
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def setting(name):
    value = os.environ.get(name)
    if not value:
        raise ImproperlyConfigured(f"{name} is missing. Copy .env.example to .env and fill it in.")
    return value


LUMOAUTH_URL = os.environ.get("LUMOAUTH_URL") or "https://app.lumoauth.dev"
LUMOAUTH_ORG_ID = setting("LUMOAUTH_ORG_ID")
LUMOAUTH_CLIENT_ID = setting("LUMOAUTH_CLIENT_ID")
# Empty for a public (PKCE-only) client such as the Starter App.
LUMOAUTH_CLIENT_SECRET = os.environ.get("LUMOAUTH_CLIENT_SECRET") or None

SECRET_KEY = setting("SECRET_KEY")
DEBUG = os.environ.get("DEBUG") == "true"

APP_URL = (os.environ.get("APP_URL") or "http://localhost:3000").rstrip("/")
ALLOWED_HOSTS = [urlsplit(APP_URL).hostname]
CSRF_TRUSTED_ORIGINS = [APP_URL]

INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "starter",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    # Renews the access token before it expires.
    "starter.auth.fresh_tokens_middleware",
    # Every view needs a signed-in person, except views with @login_not_required.
    "django.contrib.auth.middleware.LoginRequiredMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "starter.urls"
WSGI_APPLICATION = "starter.wsgi.application"
LOGIN_URL = "login"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
            ],
        },
    },
]

# The tokens are in the session, and the session is in the database. The
# browser holds only its random key.
SESSION_COOKIE_AGE = 7 * 24 * 60 * 60
SESSION_COOKIE_SECURE = APP_URL.startswith("https:")
CSRF_COOKIE_SECURE = SESSION_COOKIE_SECURE
CSRF_COOKIE_HTTPONLY = True

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": BASE_DIR / "db.sqlite3",
        # SQLite has no row locks. IMMEDIATE locks the file instead, and
        # starter/auth.py needs one of the two. Remove OPTIONS for PostgreSQL.
        "OPTIONS": {"transaction_mode": "IMMEDIATE", "timeout": 20},
    }
}

USE_TZ = True
