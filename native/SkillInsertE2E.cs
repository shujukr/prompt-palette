using System;
using System.Diagnostics;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class SkillInsertE2E
{
    [DllImport("user32.dll")] private static extern void keybd_event(byte vk, byte scan, uint flags, IntPtr extra);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("kernel32.dll")] private static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] private static extern bool AttachThreadInput(uint a, uint b, bool attach);
    [DllImport("user32.dll")] private static extern IntPtr SetFocus(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int cmd);

    private const byte VK_CONTROL = 0x11;
    private const byte VK_MENU = 0x12;
    private const byte VK_P = 0x50;
    private const byte VK_TAB = 0x09;
    private const uint KEYUP = 0x0002;

    private static Form form;
    private static RichTextBox box;
    private static string original;

    [STAThread]
    private static int Main(string[] args)
    {
        // 用法：SkillInsertE2E.exe <关键字> [期望文本片段]
        string keyword = args.Length > 0 ? args[0] : "airtable-cli";
        string expect = args.Length > 1 ? args[1] : "";
        original = "ORIGINAL-" + Guid.NewGuid().ToString("N").Substring(0, 8);
        Clipboard.SetText(original);

        form = new Form { Text = "PromptPalette Skill Target", Width = 760, Height = 460, StartPosition = FormStartPosition.CenterScreen };
        box = new RichTextBox { Dock = DockStyle.Fill, Font = new Font("Microsoft YaHei UI", 10f) };
        form.Controls.Add(box);
        form.Shown += (s, e) =>
        {
            form.Activate();
            box.Focus();
            ThreadPool.QueueUserWorkItem(_ => Run(keyword, expect));
        };

        Application.Run(form);
        return 0;
    }

    private static void Run(string keyword, string expect)
    {
        string captured = "";
        string clip = "";
        bool ok = false;
        bool restored = false;

        try
        {
            Thread.Sleep(700);
            form.Invoke((Action)(() => { ForceForeground(form.Handle); box.Focus(); SetFocus(box.Handle); }));
            Thread.Sleep(300);

            // 面板由 --show=skills --pp-query=<keyword> 预置好状态，
            // 并会在 4.5s 左右由应用自身触发回车插入。
            // 这里只等待结果，避免测试进程抢走焦点。
            Thread.Sleep(14000);

            form.Invoke((Action)(() =>
            {
                captured = box.Text;
                clip = Clipboard.ContainsText() ? Clipboard.GetText() : "";
            }));
            restored = clip == original;
        }
        catch (Exception ex)
        {
            Console.WriteLine("ERROR " + ex.Message);
        }
        finally
        {
            Console.WriteLine("captured=" + captured.Replace("\r\n", "\\n"));
            Console.WriteLine("clipboard_restored=" + restored);
            if (expect.Length > 0) Console.WriteLine("expect_ok=" + captured.Contains(expect));
            try { form.Invoke((Action)(() => form.Close())); } catch { }
        }
    }

    private static void Tap(byte vk, int times)
    {
        for (int i = 0; i < times; i++)
        {
            keybd_event(vk, 0, 0, IntPtr.Zero);
            Thread.Sleep(40);
            keybd_event(vk, 0, KEYUP, IntPtr.Zero);
            Thread.Sleep(120);
        }
    }

    /** 后台进程默认抢不到前台，用 ALT 解锁 + 线程附加再 SetForegroundWindow */
    private static void ForceForeground(IntPtr hwnd)
    {
        ShowWindow(hwnd, 9);
        keybd_event(0x12, 0, 0, IntPtr.Zero);
        keybd_event(0x12, 0, KEYUP, IntPtr.Zero);
        Thread.Sleep(40);

        IntPtr fg = GetForegroundWindow();
        uint pid;
        uint fgThread = GetWindowThreadProcessId(fg, out pid);
        uint targetThread = GetWindowThreadProcessId(hwnd, out pid);
        uint cur = GetCurrentThreadId();

        bool a = fgThread != 0 && fgThread != cur && AttachThreadInput(cur, fgThread, true);
        bool b = targetThread != 0 && targetThread != cur && AttachThreadInput(cur, targetThread, true);
        try
        {
            BringWindowToTop(hwnd);
            SetForegroundWindow(hwnd);
            SetFocus(hwnd);
        }
        finally
        {
            if (b) AttachThreadInput(cur, targetThread, false);
            if (a) AttachThreadInput(cur, fgThread, false);
        }
    }

    private static void PressEnter()
    {
        keybd_event(0x0D, 0, 0, IntPtr.Zero);
        Thread.Sleep(40);
        keybd_event(0x0D, 0, KEYUP, IntPtr.Zero);
    }

    private static void TypeAscii(string text)
    {
        foreach (char c in text)
        {
            byte vk = (byte)char.ToUpperInvariant(c);
            keybd_event(vk, 0, 0, IntPtr.Zero);
            Thread.Sleep(30);
            keybd_event(vk, 0, KEYUP, IntPtr.Zero);
            Thread.Sleep(30);
        }
    }
}
