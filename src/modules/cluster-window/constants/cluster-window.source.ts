import { meterPercent } from '../utils/tile-meter';
import {
  TILE_METER_PEAK_LINE_PX,
  TILE_METER_RED_FROM_DB,
  TILE_METER_WIDTH_PX,
  TILE_METER_YELLOW_FROM_DB,
} from './tile-meter.constants';

// Hosted by Windows PowerShell through Add-Type, so the window needs no extra binary: WinForms and
// System.Web.Extensions ship with .NET Framework 4 on every supported Windows.
export const CLUSTER_WINDOW_SOURCE = `
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

public sealed class ClusterWindow : Form {
  [DllImport("shcore.dll")] static extern int SetProcessDpiAwareness(int value);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

  const int CaptionHeight = 22;
  static readonly Color Back = Color.FromArgb(0x0b, 0x11, 0x1c);
  static readonly Color CaptionBack = Color.FromArgb(0x17, 0x20, 0x31);
  static readonly Color LiveText = Color.FromArgb(0x45, 0xd1, 0x9a);
  static readonly Color IdleText = Color.FromArgb(0x8a, 0x93, 0xa4);
  static readonly Color AiBadge = Color.FromArgb(0x7c, 0x5c, 0xff);
  static readonly Color HumanBadge = Color.FromArgb(0x1f, 0x8a, 0xc0);
  static readonly Color MeterTrack = Color.FromArgb(0x26, 0x2f, 0x3f);
  static readonly Color MeterGreen = Color.FromArgb(0x45, 0xd1, 0x9a);
  static readonly Color MeterYellow = Color.FromArgb(0xf5, 0xc5, 0x42);
  static readonly Color MeterRed = Color.FromArgb(0xef, 0x44, 0x44);
  const float MeterYellowFrom = ${meterPercent(TILE_METER_YELLOW_FROM_DB)}f;
  const float MeterRedFrom = ${meterPercent(TILE_METER_RED_FROM_DB)}f;
  const int MeterWidth = ${TILE_METER_WIDTH_PX};
  const int MeterPeakLine = ${TILE_METER_PEAK_LINE_PX};

  // Beside the video panel, not over it: a control over it is not painted above mpv's own child window.
  sealed class MeterBar : Control {
    float level, peak = -1;
    public MeterBar() {
      SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer, true);
      BackColor = MeterTrack;
    }
    /** Heights in percent; a peak at the bottom (silence) or below (no level) hides the peak line. */
    public void SetLevels(float level, float peak) {
      if (level == this.level && peak == this.peak) return;
      this.level = level; this.peak = peak;
      Invalidate();
    }
    protected override void OnPaint(PaintEventArgs e) {
      int w = ClientSize.Width, h = ClientSize.Height;
      e.Graphics.Clear(MeterTrack);
      Zone(e.Graphics, w, h, 0, Math.Min(level, MeterYellowFrom), MeterGreen);
      Zone(e.Graphics, w, h, MeterYellowFrom, Math.Min(level, MeterRedFrom), MeterYellow);
      Zone(e.Graphics, w, h, MeterRedFrom, level, MeterRed);
      if (peak <= 0) return;
      int y = Math.Max(0, Math.Min(h - MeterPeakLine, h - (int)Math.Round(h * peak / 100f)));
      e.Graphics.FillRectangle(Brushes.White, 0, y, w, MeterPeakLine);
    }
    static void Zone(Graphics g, int w, int h, float from, float to, Color color) {
      if (to <= from) return;
      int top = h - (int)Math.Round(h * to / 100f), bottom = h - (int)Math.Round(h * from / 100f);
      using (var brush = new SolidBrush(color)) g.FillRectangle(brush, 0, top, w, bottom - top);
    }
  }

  sealed class Tile { public Panel Frame; public Panel Strip; public Label Caption; public Label Badge; public Panel Video; public MeterBar Meter; }

  readonly Dictionary<string, Tile> tiles = new Dictionary<string, Tile>();
  readonly JavaScriptSerializer json = new JavaScriptSerializer();
  readonly TextWriter output;
  readonly System.Windows.Forms.Timer settle = new System.Windows.Forms.Timer();
  Dictionary<string, object> view;
  string appliedGeometry;

  ClusterWindow(TextWriter output) {
    this.output = output;
    Text = "Monitor Livestream - mpv";
    BackColor = Back;
    StartPosition = FormStartPosition.Manual;
    settle.Interval = 800;
    settle.Tick += delegate { settle.Stop(); ReportGeometry(); };
    Resize += delegate {
      Place();
      // A minimized window has no client area; the grid keeps the last real one.
      if (ClientSize.Width > 0 && ClientSize.Height > 0)
        Send(new Dictionary<string, object> { { "type", "size" }, { "width", ClientSize.Width }, { "height", ClientSize.Height } });
      settle.Stop(); settle.Start();
    };
    Move += delegate { settle.Stop(); settle.Start(); };
    // Task Manager's "End task" and other tools close with a reason other than UserClosing; only the service ends the window.
    FormClosing += (s, e) => {
      if (e.CloseReason == CloseReason.ApplicationExitCall || e.CloseReason == CloseReason.WindowsShutDown) return;
      e.Cancel = true;
      WindowState = FormWindowState.Minimized;
    };
    // A window closed anyway takes its tile handles with it; exiting lets the service start a new one.
    FormClosed += delegate { Application.Exit(); };
  }

  void Send(Dictionary<string, object> message) {
    lock (output) { output.WriteLine(json.Serialize(message)); output.Flush(); }
  }

  void ReportGeometry() {
    if (!Visible || WindowState == FormWindowState.Minimized) return;
    bool max = WindowState == FormWindowState.Maximized;
    Rectangle b = Bounds;
    int x = max ? 0 : b.X, y = max ? 0 : b.Y, w = max ? 0 : b.Width, h = max ? 0 : b.Height;
    // The saved place comes back in the next view; it must not move a window the operator may be dragging again.
    appliedGeometry = x + "," + y + "," + w + "," + h;
    Send(new Dictionary<string, object> { { "type", "geometry" }, { "x", x }, { "y", y }, { "width", w }, { "height", h } });
  }

  Tile Ensure(string key) {
    Tile tile;
    if (tiles.TryGetValue(key, out tile)) return tile;
    tile = new Tile();
    tile.Frame = new Panel { BackColor = Color.Black, Visible = false };
    tile.Strip = new Panel { Dock = DockStyle.Top, Height = CaptionHeight, BackColor = CaptionBack };
    tile.Caption = new Label {
      Dock = DockStyle.Fill, ForeColor = IdleText,
      TextAlign = ContentAlignment.MiddleLeft, Padding = new Padding(8, 0, 0, 0),
      Font = new Font("Segoe UI", 9f), AutoEllipsis = true };
    // Inside the caption strip: a control over the video panel is not painted above mpv's own child window.
    tile.Badge = new Label {
      Dock = DockStyle.Right, AutoSize = true, MinimumSize = new Size(0, CaptionHeight), Padding = new Padding(8, 0, 8, 0), ForeColor = Color.White, Visible = false,
      TextAlign = ContentAlignment.MiddleCenter, Font = new Font("Segoe UI", 8f, FontStyle.Bold) };
    // Fill first, then Right: the last added control docks first, so the badge takes its width before the text.
    tile.Strip.Controls.Add(tile.Caption);
    tile.Strip.Controls.Add(tile.Badge);
    tile.Video = new Panel { Dock = DockStyle.Fill, BackColor = Color.Black };
    tile.Meter = new MeterBar { Dock = DockStyle.Right, Width = MeterWidth };
    // Docked last to first: the strip spans the top, the meter the right edge below it, the video the rest.
    tile.Frame.Controls.Add(tile.Video);
    tile.Frame.Controls.Add(tile.Meter);
    tile.Frame.Controls.Add(tile.Strip);
    Controls.Add(tile.Frame);
    tiles[key] = tile;
    return tile;
  }

  void Place() {
    if (view == null) return;
    int rows = Convert.ToInt32(view["rows"]), columns = Convert.ToInt32(view["columns"]), gap = Convert.ToInt32(view["gap"]);
    var seen = new HashSet<string>();
    int index = 0;
    foreach (object item in (System.Collections.ArrayList)view["tiles"]) {
      var t = (Dictionary<string, object>)item;
      string key = (string)t["key"];
      seen.Add(key);
      Tile tile;
      if (!tiles.TryGetValue(key, out tile)) continue;
      tile.Caption.Text = (string)t["caption"];
      tile.Caption.ForeColor = (bool)t["live"] ? LiveText : IdleText;
      string badge = (string)t["badge"];
      tile.Badge.Text = badge;
      tile.Badge.BackColor = (bool)t["badge_ai"] ? AiBadge : HumanBadge;
      tile.Badge.Visible = badge.Length > 0;
      if (!(bool)t["visible"]) { tile.Frame.Visible = false; continue; }
      int r = index / columns, c = index % columns;
      index++;
      int x0 = ClientSize.Width * c / columns, x1 = ClientSize.Width * (c + 1) / columns;
      int y0 = ClientSize.Height * r / rows, y1 = ClientSize.Height * (r + 1) / rows;
      tile.Frame.SetBounds(x0 + gap / 2, y0 + gap / 2, Math.Max(0, x1 - x0 - gap), Math.Max(0, y1 - y0 - gap));
      tile.Frame.Visible = true;
    }
    foreach (var pair in tiles) if (!seen.Contains(pair.Key)) pair.Value.Frame.Visible = false;
  }

  void ApplyGeometry(Dictionary<string, object> v) {
    string geometry = v["x"] + "," + v["y"] + "," + v["width"] + "," + v["height"];
    if (geometry == appliedGeometry) return;
    appliedGeometry = geometry;
    int w = Convert.ToInt32(v["width"]), h = Convert.ToInt32(v["height"]);
    if (w > 0 && h > 0) {
      WindowState = FormWindowState.Normal;
      SetBounds(Convert.ToInt32(v["x"]), Convert.ToInt32(v["y"]), w, h);
    } else {
      WindowState = FormWindowState.Maximized;
    }
  }

  void Apply(string line) {
    var m = json.Deserialize<Dictionary<string, object>>(line);
    string type = (string)m["type"];
    if (type == "tile") {
      Tile tile = Ensure((string)m["key"]);
      Send(new Dictionary<string, object> { { "type", "wid" }, { "key", m["key"] }, { "wid", tile.Video.Handle.ToInt64() } });
    } else if (type == "remove") {
      Tile tile;
      if (tiles.TryGetValue((string)m["key"], out tile)) { tiles.Remove((string)m["key"]); tile.Frame.Dispose(); }
    } else if (type == "view") {
      view = m;
      TopMost = (bool)m["ontop"];
      bool show = (bool)m["show"];
      if (show && !Visible) { appliedGeometry = null; Show(); }
      if (show) ApplyGeometry(m);
      if (!show && Visible) Hide();
      Place();
    } else if (type == "levels") {
      var levels = (Dictionary<string, object>)m["levels"];
      foreach (var pair in tiles) {
        object value;
        if (levels.TryGetValue(pair.Key, out value)) {
          var heights = (System.Collections.ArrayList)value;
          pair.Value.Meter.SetLevels(Convert.ToSingle(heights[0]), Convert.ToSingle(heights[1]));
        } else {
          pair.Value.Meter.SetLevels(0, -1);
        }
      }
    }
  }

  public static void Run() {
    // Physical pixels, like the work area query; shcore.dll is missing before Windows 8.1 and refuses a process that already chose.
    try { if (SetProcessDpiAwareness(2) != 0) SetProcessDPIAware(); } catch (Exception) { SetProcessDPIAware(); }
    Application.EnableVisualStyles();
    var input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false));
    var output = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));
    var window = new ClusterWindow(output);
    IntPtr created = window.Handle;
    var reader = new Thread(() => {
      string line;
      while ((line = input.ReadLine()) != null) {
        string current = line;
        window.BeginInvoke((Action)(() => {
          try { window.Apply(current); }
          catch (Exception error) { window.Send(new Dictionary<string, object> { { "type", "error" }, { "message", error.Message } }); }
        }));
      }
      window.BeginInvoke((Action)(() => Application.Exit()));
    });
    reader.IsBackground = true;
    reader.Start();
    window.Send(new Dictionary<string, object> { { "type", "ready" } });
    Application.Run();
  }
}
`;
