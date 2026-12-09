using System;
using System.Drawing;
using System.IO;
using System.Text;
using System.Windows.Forms;

internal static class TargetApp
{
    [STAThread]
    private static int Main(string[] args)
    {
        string outFile = args.Length > 0 ? args[0] : Path.Combine(Path.GetTempPath(), "pp-target.txt");
        var form = new Form { Text = "PromptPalette Target", Width = 640, Height = 400, StartPosition = FormStartPosition.CenterScreen };
        var box = new RichTextBox { Dock = DockStyle.Fill, Font = new Font("Consolas", 11f) };
        form.Controls.Add(box);

        var timer = new Timer { Interval = 300 };
        timer.Tick += (s, e) =>
        {
            try { File.WriteAllText(outFile, box.Text, new UTF8Encoding(false)); } catch { }
        };

        form.Shown += (s, e) =>
        {
            form.Activate();
            box.Focus();
            timer.Start();
        };
        form.FormClosed += (s, e) => { timer.Stop(); try { File.WriteAllText(outFile, box.Text, new UTF8Encoding(false)); } catch { } };

        Application.Run(form);
        return 0;
    }
}
