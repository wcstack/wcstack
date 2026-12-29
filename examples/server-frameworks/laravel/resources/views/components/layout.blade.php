@props(['title'])
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>{{ $title }}</title>
    <link rel="icon" href="data:,">
    <link rel="stylesheet" href="{{ asset('style.css') }}">
    <script type="module" src="https://cdn.jsdelivr.net/npm/wcstack@5/dist/auto.min.js"></script>
  </head>
  <body>
    <nav><a href="{{ route('orders.create') }}">Order</a> <a href="{{ route('orders.index') }}">Your orders</a></nav>
    <h1>{{ $title }}</h1>
    {{ $slot }}
  </body>
</html>
