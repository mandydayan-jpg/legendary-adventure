# Answers simple questions about the windows on the screen. One JSON request per line.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System; using System.Text; using System.Collections.Generic; using System.Runtime.InteropServices;
public static class Lab {
  public delegate bool EnumProc(IntPtr h, IntPtr l);
  public struct RECT { public int L, T, R, B; }
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc p, IntPtr l);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out int v, int s);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint f, UIntPtr e);
  public static void Click(int x, int y, int times) { SetCursorPos(x, y); for (int i = 0; i < times; i++) { mouse_event(2, 0, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(40); mouse_event(4, 0, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(60); } }
  public static void Combo(byte first, byte vk) { keybd_event(first, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(60); Key(vk); System.Threading.Thread.Sleep(60); keybd_event(first, 0, 2, UIntPtr.Zero); }
  public static void Key(byte vk) { keybd_event(vk, 0, 0, UIntPtr.Zero); System.Threading.Thread.Sleep(40); keybd_event(vk, 0, 2, UIntPtr.Zero); }
  [DllImport("user32.dll")] static extern bool SystemParametersInfo(uint a, uint b, ref uint v, uint f);
  [DllImport("user32.dll", EntryPoint="SystemParametersInfo")] static extern bool SetInfo(uint a, uint b, IntPtr v, uint f);
  public static string Lock(uint ms) { uint before = 0; SystemParametersInfo(0x2000, 0, ref before, 0); bool ok = SetInfo(0x2001, 0, new IntPtr(ms), 0); uint after = 0; SystemParametersInfo(0x2000, 0, ref after, 0); return before + " -> " + after + " (" + ok + ")"; }
  static string Name(IntPtr h) { var t = new StringBuilder(300); GetWindowText(h, t, 300); var c = new StringBuilder(200); GetClassName(h, c, 200); uint pid; GetWindowThreadProcessId(h, out pid); string p = "?"; try { p = System.Diagnostics.Process.GetProcessById((int)pid).ProcessName; } catch {} RECT r; GetWindowRect(h, out r); return p + " [" + t + "] " + c + (IsIconic(h) ? " MINIMISED" : "") + " " + r.L + "," + r.T + " " + (r.R - r.L) + "x" + (r.B - r.T); }
  public static string[] Windows() { var list = new List<string>(); list.Add("FRONT: " + Name(GetForegroundWindow())); EnumWindows((h, l) => { int cloaked; DwmGetWindowAttribute(h, 14, out cloaked, 4); RECT r; GetWindowRect(h, out r); if (IsWindowVisible(h) && cloaked == 0 && r.R - r.L > 1) list.Add(Name(h)); return true; }, IntPtr.Zero); return list.ToArray(); }
}
"@
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $request = $line | ConvertFrom-Json
  $answer = $null
  try {
    switch ($request.do) {
      'lock' { $answer = [Lab]::Lock([uint32]$request.ms) }
      'windows' { $answer = [Lab]::Windows() }
      'click' { [Lab]::Click($request.x, $request.y, $request.times) }
      'key' { [Lab]::Key($request.vk) }
      'combo' { [Lab]::Combo($request.first, $request.vk) }
      'type' { [System.Windows.Forms.SendKeys]::SendWait($request.text) }
      'screen' { $area = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds; $answer = "$($area.Width)x$($area.Height)" }
      'shot' {
        $area = [System.Windows.Forms.SystemInformation]::VirtualScreen
        $image = New-Object System.Drawing.Bitmap $area.Width, $area.Height
        $graphics = [System.Drawing.Graphics]::FromImage($image)
        $graphics.CopyFromScreen($area.Left, $area.Top, 0, 0, $image.Size)
        $small = New-Object System.Drawing.Bitmap $image, ([int]($area.Width * $request.scale)), ([int]($area.Height * $request.scale))
        $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
        $quality = New-Object System.Drawing.Imaging.EncoderParameters 1
        $quality.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality), ([long]60)
        $memory = New-Object System.IO.MemoryStream
        $small.Save($memory, $codec, $quality)
        $answer = [Convert]::ToBase64String($memory.ToArray())
        $graphics.Dispose(); $image.Dispose(); $small.Dispose()
      }
    }
    [Console]::Out.WriteLine((@{ ok = $true; answer = $answer } | ConvertTo-Json -Compress -Depth 4))
  } catch { [Console]::Out.WriteLine((@{ ok = $false; answer = "$_" } | ConvertTo-Json -Compress)) }
}
