using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class InsertTest
{
    private static Form form;
    private static RichTextBox box;
    private static string result = "";
    private static string original;
    private static string payload;
    private static bool imageMode;

    [STAThread]
    private static int Main(string[] args)
    {
        string helper = Path.GetFullPath(args.Length > 0 ? args[0] : "resources\\helper\\PromptPaletteHelper.exe");
        payload = "PROMPT-INSERTED-OK\r\nsecond line 中文测试\r\nthird line";
        imageMode = args.Length > 1 && args[1] == "--image";
        original = "ORIGINAL-CLIPBOARD-" + Guid.NewGuid().ToString("N").Substring(0, 8);
        if (imageMode)
        {
            var bmp = new Bitmap(24, 16);
            using (var g = Graphics.FromImage(bmp))
            {
                g.Clear(Color.OrangeRed);
                g.FillRectangle(Brushes.Lime, 4, 4, 10, 6);
            }
            Clipboard.SetImage(bmp);
        }
        else
        {
            Clipboard.SetText(original);
        }

        var temp = Path.Combine(Path.GetTempPath(), "pp-insert-" + Guid.NewGuid().ToString("N") + ".txt");
        File.WriteAllText(temp, payload, new UTF8Encoding(false));

        form = new Form { Text = "PromptPalette Insert Test", Width = 700, Height = 420, StartPosition = FormStartPosition.CenterScreen };
        box = new RichTextBox { Dock = DockStyle.Fill, Font = new Font("Consolas", 11f) };
        form.Controls.Add(box);
        form.Shown += (s, e) =>
        {
            form.Activate();
            box.Focus();
            ThreadPool.QueueUserWorkItem(_ => RunTest(helper, temp));
        };

        Application.Run(form);
        return 0;
    }

    private static void RunTest(string helper, string temp)
    {
        try
        {
            Thread.Sleep(600);
            IntPtr hwnd = form.Handle;
            Console.WriteLine("hwnd=" + hwnd.ToInt64());

            var psi = new ProcessStartInfo(helper, "serve")
            {
                RedirectStandardInput = true,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true,
                StandardOutputEncoding = new UTF8Encoding(false),
            };
            var proc = Process.Start(psi);
            proc.StandardInput.WriteLine("paste\t" + hwnd.ToInt64() + "\t" + temp + "\t500");
            proc.StandardInput.Flush();
            string response = proc.StandardOutput.ReadLine();
            Console.WriteLine("helper=" + response);
            proc.Kill();

            Thread.Sleep(800);

            string clipboardAfter = "";
            string clipboardFormats = "";
            form.Invoke((Action)(() =>
            {
                result = box.Text;
                clipboardAfter = Clipboard.ContainsText() ? Clipboard.GetText() : "";
                clipboardFormats = string.Join(",", Clipboard.GetDataObject().GetFormats(false));
            }));

            Console.WriteLine("clipboard_after=" + clipboardAfter);
            Console.WriteLine("clipboard_formats=" + clipboardFormats);
            Console.WriteLine("clipboard_restored=" + (clipboardAfter == original));
            if (imageMode)
            {
                bool hasImage = false;
                form.Invoke((Action)(() =>
                {
                    hasImage = Clipboard.ContainsImage();
                    if (hasImage)
                    {
                        using (var img = Clipboard.GetImage())
                        {
                            Console.WriteLine("image_size=" + img.Width + "x" + img.Height);
                        }
                    }
                }));
                Console.WriteLine("image_restored=" + hasImage);
            }
            Console.WriteLine("editor_text=" + result.Replace("\r\n", "\\n"));
            Console.WriteLine("text_inserted=" + (result.Replace("\r\n", "\n").Trim() == payload.Replace("\r\n", "\n").Trim()));
        }
        catch (Exception ex)
        {
            Console.WriteLine("ERROR " + ex);
        }
        finally
        {
            try { File.Delete(temp); } catch { }
            Thread.Sleep(150);
            try { form.Invoke((Action)(() => form.Close())); } catch { }
        }
    }
}
