// Stand-in for the League game window in smoke-mayhem-e2e.mjs. Compiled at run
// time to "League of Legends.exe" so the shipped capture script finds it the
// way it finds the real game (process name). It shows one image fullscreen and
// stays foreground. A control file switches the image ("<path>") or closes it
// ("exit"); it also exits on its own after the timeout given as argument 3.
using System;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

class FakeLeague : Form
{
    readonly string control;
    string last = "";
    readonly PictureBox box = new PictureBox();

    [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
    [DllImport("kernel32.dll")] static extern uint SetThreadExecutionState(uint flags);

    // A process started from a background shell may not take the foreground
    // (focus-stealing prevention); a synthetic Alt tap lifts that lock, so the
    // capture script sees the game as the foreground owner, as in a real match.
    void TakeForeground()
    {
        keybd_event(0x12, 0, 0, UIntPtr.Zero);
        keybd_event(0x12, 0, 2, UIntPtr.Zero);
        SetForegroundWindow(Handle);
        Activate();
    }

    FakeLeague(string image, string controlPath, int timeoutSec)
    {
        control = controlPath;
        // Keep the display on while the stand-in runs: an idle display-off makes every capture black.
        SetThreadExecutionState(0x80000002u);
        Text = "League of Legends (TM) Client";
        FormBorderStyle = FormBorderStyle.None;
        StartPosition = FormStartPosition.Manual;
        Bounds = Screen.PrimaryScreen.Bounds;
        BackColor = Color.Black;
        ShowInTaskbar = true;
        box.Dock = DockStyle.Fill;
        box.SizeMode = PictureBoxSizeMode.StretchImage;
        Controls.Add(box);
        Show(image);
        var poll = new Timer { Interval = 200 };
        poll.Tick += (s, e) => Poll();
        poll.Start();
        var stop = new Timer { Interval = Math.Max(5, timeoutSec) * 1000 };
        stop.Tick += (s, e) => Close();
        stop.Start();
        Shown += (s, e) => TakeForeground();
    }

    void Show(string image)
    {
        var old = box.Image;
        using (var fs = File.OpenRead(image)) box.Image = Image.FromStream(fs);
        if (old != null) old.Dispose();
    }

    void Poll()
    {
        if (!File.Exists(control)) return;
        string cmd;
        try { cmd = File.ReadAllText(control).Trim(); } catch { return; }
        if (cmd == last) return;
        last = cmd;
        if (cmd == "exit") { Close(); return; }
        if (File.Exists(cmd)) { Show(cmd); TakeForeground(); }
    }

    [STAThread]
    static void Main(string[] args)
    {
        Application.EnableVisualStyles();
        Application.Run(new FakeLeague(args[0], args[1], args.Length > 2 ? int.Parse(args[2]) : 120));
    }
}
