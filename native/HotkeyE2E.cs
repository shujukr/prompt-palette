using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class HotkeyE2E
{
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern void keybd_event(byte vk, byte scan, uint flags, IntPtr extra);

    private const byte VK_CONTROL = 0x11;
    private const byte VK_MENU = 0x12;
    private const byte VK_P = 0x50;
    private const uint KEYUP = 0x0002;

    private static Form form;
    private static RichTextBox box;
    private static string original;
    private static string payload = "ZZ-HOTKEY-INSERT-OK";

    [STAThread]
    private static int Main(string[] args)
    {
        original = "ORIGINAL-CLIPBOARD-" + Guid.NewGuid().ToString("N").Substring(0, 8);
        Clipboard.SetText(original);

        form = new Form { Text = "PromptPalette Target", Width = 640, Height = 400, StartPosition = FormStartPosition.CenterScreen };
        box = new RichTextBox { Dock = DockStyle.Fill, Font = new Font("Consolas", 11f) };
        form.Controls.Add(box);
        form.Shown += (s, e) =>
        {
            form.Activate();
            box.Focus();
            ThreadPool.QueueUserWorkItem(_ => Run());
        };

        Application.Run(form);
        return 0;
    }

    private static void Run()
    {
        bool inserted = false;
        bool restored = false;
        string captured = "";
        string clip = "";
        string diff = "";

        try
        {
            Thread.Sleep(700);
            form.Invoke((Action)(() => { form.Activate(); box.Focus(); }));
            Thread.Sleep(300);

            keybd_event(VK_CONTROL, 0, 0, IntPtr.Zero);
            keybd_event(VK_MENU, 0, 0, IntPtr.Zero);
            keybd_event(VK_P, 0, 0, IntPtr.Zero);
            Thread.Sleep(60);
            keybd_event(VK_P, 0, KEYUP, IntPtr.Zero);
            keybd_event(VK_MENU, 0, KEYUP, IntPtr.Zero);
            keybd_event(VK_CONTROL, 0, KEYUP, IntPtr.Zero);

            Thread.Sleep(3500);

            Thread.Sleep(1200);
            Console.WriteLine("fg_before_keys=" + GetForegroundWindow().ToInt64());
            PressEnter();
            Thread.Sleep(2200);

            form.Invoke((Action)(() =>
            {
                captured = box.Text;
                clip = Clipboard.ContainsText() ? Clipboard.GetText() : "";
            }));

            string normalized = captured.Replace("\r\n", "\n").Trim();
            string expected = payload.Replace("\r\n", "\n").Trim();
            inserted = normalized == expected;
            diff = inserted ? "none" : "[" + normalized + "] vs [" + expected + "]";
            restored = clip == original;
        }
        catch (Exception ex)
        {
            Console.WriteLine("ERROR " + ex.Message);
        }
        finally
        {
            Console.WriteLine("inserted_text=" + captured.Replace("\r\n", "\\n"));
            Console.WriteLine("insert_ok=" + inserted);
            Console.WriteLine("insert_length=" + captured.Length + " expected=" + payload.Length);
            Console.WriteLine("diff=" + diff);
            Console.WriteLine("clipboard_after=" + clip);
            Console.WriteLine("clipboard_restored=" + restored);
            try { form.Invoke((Action)(() => form.Close())); } catch { }
        }
    }

    private static void TypeText(string text)
    {
        foreach (char c in text)
        {
            byte vk = (byte)char.ToUpperInvariant(c);
            keybd_event(vk, 0, 0, IntPtr.Zero);
            Thread.Sleep(25);
            keybd_event(vk, 0, KEYUP, IntPtr.Zero);
            Thread.Sleep(25);
        }
    }

    private static void SendChar(char c)
    {
        var inputs = new INPUT[2];
        inputs[0].type = 1;
        inputs[0].u.ki.wScan = c;
        inputs[0].u.ki.dwFlags = 0x0004;
        inputs[1].type = 1;
        inputs[1].u.ki.wScan = c;
        inputs[1].u.ki.dwFlags = 0x0004 | 0x0002;
        SendInput(2, inputs, Marshal.SizeOf(typeof(INPUT)));
        Thread.Sleep(20);
    }

    private static void PressEnter()
    {
        keybd_event(0x0D, 0, 0, IntPtr.Zero);
        Thread.Sleep(30);
        keybd_event(0x0D, 0, KEYUP, IntPtr.Zero);
    }

    private static void PressDown()
    {
        keybd_event(0x28, 0, 0, IntPtr.Zero);
        Thread.Sleep(25);
        keybd_event(0x28, 0, KEYUP, IntPtr.Zero);
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT
    {
        public uint type;
        public InputUnion u;
    }

    [StructLayout(LayoutKind.Explicit)]
    private struct InputUnion
    {
        [FieldOffset(0)] public KEYBDINPUT ki;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT
    {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [DllImport("user32.dll")]
    private static extern uint SendInput(uint n, INPUT[] inputs, int size);
}
