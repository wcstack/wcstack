<x-layout title="Order coffee beans">
    <script type="application/json" id="seed">@json($seed)</script>
    <wcs-state mount="page" state="seed"></wcs-state>
    <wcs-state src="{{ asset('order.js') }}"></wcs-state>

    @if ($errors->any())
    <ul class="error" role="alert">
      @foreach ($errors->unique() as $error)<li>{{ $error }}</li>@endforeach
    </ul>
    @endif

    <form method="post" action="{{ route('orders.store') }}">
      @csrf
      <label>Name <input name="name" value="{{ old('name') }}" maxlength="50" autocomplete="name" required></label>
      <table>
        <thead><tr><th>Beans (100 g)</th><th class="number">Price</th><th>Bags</th><th class="number">Subtotal</th></tr></thead>
        <tbody>
          @foreach ($items as $i => $item)
          <tr>
            <td><label for="{{ $item['id'] }}">{{ $item['name'] }}</label></td>
            <td class="number">¥{{ number_format($item['price']) }}</td>
            <td><input type="number" id="{{ $item['id'] }}" name="quantities[{{ $item['id'] }}]" value="{{ $item['quantity'] }}" min="0" max="{{ $item['stock'] }}"
                       data-wcs="value#init=none: page.items.{{ $i }}.quantity"></td>
            <td class="number">¥<span data-wcs="textContent: page.items.{{ $i }}.subtotal|locale(en-US)">{{ number_format($item['subtotal']) }}</span></td>
          </tr>
          @endforeach
        </tbody>
      </table>
      <p>Total <strong>¥<output data-wcs="textContent: total|locale(en-US)">{{ number_format($total) }}</output></strong></p>
      <button data-wcs="disabled: isEmpty">Place the order</button>
    </form>
</x-layout>
