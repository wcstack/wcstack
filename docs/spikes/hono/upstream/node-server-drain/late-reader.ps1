# A browser-like late reader on Windows (.NET sockets): sends the whole body, reads only after the send finished or failed.
#   late-reader.ps1 -Port 3150 -Path /limited -Size 13631488 [-Rate 2097152]
param([int]$Port, [string]$Path, [int]$Size, [int]$Rate = 0)
$s = New-Object System.Net.Sockets.Socket([System.Net.Sockets.AddressFamily]::InterNetwork, [System.Net.Sockets.SocketType]::Stream, [System.Net.Sockets.ProtocolType]::Tcp)
$s.Connect("127.0.0.1", $Port)
$head = [Text.Encoding]::ASCII.GetBytes("POST $Path HTTP/1.1`r`nHost: localhost`r`nContent-Type: application/octet-stream`r`nContent-Length: $Size`r`n`r`n")
[void]$s.Send($head)
$chunk = New-Object byte[] 65536
$sent = 0
$sendError = "None"
$watch = [Diagnostics.Stopwatch]::StartNew()
try {
  while ($sent -lt $Size) {
    $n = [Math]::Min(65536, $Size - $sent)
    [void]$s.Send($chunk, 0, $n, [System.Net.Sockets.SocketFlags]::None)
    $sent += $n
    if ($Rate -gt 0) { Start-Sleep -Milliseconds ([int](1000 * $n / $Rate)) }
  }
} catch {
  $inner = $_.Exception.InnerException
  if ($inner -and $inner.SocketErrorCode) { $sendError = "$($inner.SocketErrorCode)" } else { $sendError = $_.Exception.Message }
}
$elapsed = $watch.ElapsedMilliseconds
$s.ReceiveTimeout = 2000
$buffer = New-Object byte[] 4096
try {
  $read = $s.Receive($buffer)
  if ($read -gt 0) { $response = ([Text.Encoding]::ASCII.GetString($buffer, 0, $read) -split "`r`n")[0] } else { $response = "connection closed, no response" }
} catch {
  $inner = $_.Exception.InnerException
  if ($inner -and $inner.SocketErrorCode) { $response = "$($inner.SocketErrorCode), no response" } else { $response = "$($_.Exception.Message), no response" }
}
$s.Close()
"sent $sent of $Size bytes in $elapsed ms, send error: $sendError; then read: $response"
