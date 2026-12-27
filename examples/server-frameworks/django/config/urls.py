from django.urls import path

from shop import views

urlpatterns = [
    path("", views.new_order, name="new_order"),
    path("orders", views.orders, name="orders"),
    path("orders/<int:order_id>", views.update_order, name="update_order"),
]
