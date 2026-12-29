import json

from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.urls import reverse
from django.views.decorators.http import require_GET, require_http_methods

from .forms import OrderForm


def order_page(request, form, status=200):
    items = form.items()
    # `subtotal` is a getter of order.js
    seed = {"items": [{key: item[key] for key in ("id", "price", "quantity")} for item in items]}
    total = sum(item["subtotal"] for item in items)
    return render(request, "shop/order.html", {"form": form, "items": items, "total": total, "seed": seed}, status=status)


@require_GET
def new_order(request):
    return order_page(request, OrderForm())


@require_http_methods(["GET", "POST"])
def orders(request):
    saved = request.session.get("orders", [])
    if request.method == "GET":
        seed = {"orders": [{**order, "url": reverse("update_order", args=[order["id"]])} for order in saved]}
        return render(request, "shop/orders.html", {"seed": seed})

    form = OrderForm(request.POST)
    if not form.is_valid():
        return order_page(request, form, status=422)

    items = [item for item in form.items() if item["quantity"]]
    order = {
        "id": saved[0]["id"] + 1 if saved else 1,
        "name": form.cleaned_data["name"],
        "summary": ", ".join(f"{item['quantity']} × {item['name']}" for item in items),
        # the price is the server's: the total the page showed is not sent
        "total": sum(item["subtotal"] for item in items),
        "collected": False,
    }
    request.session["orders"] = [order, *saved][:10]
    return redirect("orders")


@require_http_methods(["PATCH"])
def update_order(request, order_id):
    saved = request.session.get("orders", [])
    order = next((order for order in saved if order["id"] == order_id), None)
    if order is None:
        return JsonResponse({"message": "No such order."}, status=404)
    collected = json.loads(request.body).get("collected")
    if not isinstance(collected, bool):
        return JsonResponse({"message": "collected must be true or false."}, status=422)
    order["collected"] = collected
    request.session["orders"] = saved
    return JsonResponse({"id": order_id, "collected": collected})
