<x-layout title="Your orders">
    <script type="application/json" id="seed">@json($seed)</script>
    <wcs-state mount="page" state="seed"></wcs-state>
    <wcs-state src="{{ asset('orders.js') }}"></wcs-state>
    <wcs-fetch-defaults>
      <wcs-fetch-header name="Accept" value="application/json"></wcs-fetch-header>
      <wcs-fetch-header name="X-CSRF-TOKEN" value="{{ csrf_token() }}"></wcs-fetch-header>
    </wcs-fetch-defaults>
    <wcs-fetch manual data-wcs="command.fetch: $command.save; eventToken.value: saved; loading: saving; error: error"></wcs-fetch>

    <template data-wcs="if: isEmpty"><p>No orders yet.</p></template>
    <template data-wcs="if: isEmpty|not">
      <p><span data-wcs="textContent: waiting"></span> waiting to be collected</p>
      <template data-wcs="if: error"><p class="error" role="alert">The order was not changed. Try again.</p></template>
      <table>
        <thead><tr><th>No.</th><th>Name</th><th>Beans</th><th class="number">Total</th><th></th></tr></thead>
        <tbody>
          <template data-wcs="for: page.orders">
            <tr data-wcs="class.collected: .collected">
              <td data-wcs="textContent: .id"></td>
              <td data-wcs="textContent: .name"></td>
              <td data-wcs="textContent: .summary"></td>
              <td class="number">¥<span data-wcs="textContent: .total|locale(en-US)"></span></td>
              <td><button type="button" data-wcs="textContent: .action; onclick: toggle; disabled: saving"></button></td>
            </tr>
          </template>
        </tbody>
      </table>
    </template>
</x-layout>
