<?php

namespace App\Http\Controllers;

use App\Menu;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Collection;
use Illuminate\View\View;

class OrderController
{
    public function create(Request $request): View
    {
        // After a failed validation Laravel sends the browser back here, with what was entered in old()
        $items = $this->items($request->old('quantities', []));

        return view('orders.create', [
            'items' => $items,
            'total' => $items->sum('subtotal'),
            // `subtotal` is a getter of order.js
            'seed' => ['items' => $items->select(['id', 'price', 'quantity'])],
        ]);
    }

    public function store(Request $request): RedirectResponse
    {
        $rules = ['name' => ['required', 'string', 'max:50'], 'quantities' => ['required', 'array']];
        foreach (Menu::ITEMS as $item) {
            $rules["quantities.{$item['id']}"] = ['nullable', 'integer', 'between:0,'.$item['stock']];
        }
        $input = $request->validate($rules, [
            'name.*' => 'Enter your name, in 50 characters or fewer.',
            'quantities.*.*' => 'Choose a quantity we have in stock.',
        ]);

        $items = $this->items($input['quantities'])->where('quantity', '>', 0);
        if ($items->isEmpty()) {
            return back()->withInput()->withErrors(['quantities' => 'Choose at least one bag.']);
        }

        $orders = $request->session()->get('orders', []);
        array_unshift($orders, [
            'id' => ($orders[0]['id'] ?? 0) + 1,
            'name' => $input['name'],
            'summary' => $items->map(fn ($item) => "{$item['quantity']} × {$item['name']}")->implode(', '),
            // the price is the server's: the total the page showed is not sent
            'total' => $items->sum('subtotal'),
            'collected' => false,
        ]);
        $request->session()->put('orders', array_slice($orders, 0, 10));

        return to_route('orders.index');
    }

    public function index(Request $request): View
    {
        $orders = collect($request->session()->get('orders', []))
            ->map(fn ($order) => [...$order, 'url' => route('orders.update', $order['id'], absolute: false)]);

        return view('orders.index', ['seed' => ['orders' => $orders]]);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $orders = $request->session()->get('orders', []);
        $row = collect($orders)->search(fn ($order) => $order['id'] === $id);
        abort_if($row === false, 404, 'No such order.');

        $collected = $request->validate(['collected' => ['required', 'boolean']])['collected'];
        $orders[$row]['collected'] = $collected;
        $request->session()->put('orders', $orders);

        return response()->json(['id' => $id, 'collected' => $collected]);
    }

    /** The products with the quantities as entered: what the page shows and what its state starts with. */
    private function items(array $quantities): Collection
    {
        return collect(Menu::ITEMS)->map(function ($item) use ($quantities) {
            $quantity = (int) ($quantities[$item['id']] ?? 0);

            return [...$item, 'quantity' => $quantity, 'subtotal' => $item['price'] * $quantity];
        });
    }
}
