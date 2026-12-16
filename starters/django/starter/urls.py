from django.urls import path

from . import views

urlpatterns = [
    path("", views.home, name="home"),
    path("profile", views.profile, name="profile"),
    path("editor", views.editor, name="editor"),
    path("auth/login", views.login, name="login"),
    path("auth/callback", views.callback, name="callback"),
    path("auth/logout", views.logout, name="logout"),
]
