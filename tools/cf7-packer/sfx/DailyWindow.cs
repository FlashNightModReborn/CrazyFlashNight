// Windows ZIP 的显示层。仅读取安装状态，回复一次经用户确认的游戏目录或取消。
// 安装器独占事务、日志、校验和回滚。此窗口不运行安装命令，也不写入游戏文件。
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class DailyWindow : Form
{
    readonly Color ink = Color.FromArgb(27, 44, 62);
    readonly Color muted = Color.FromArgb(82, 99, 117);
    readonly Color accent = Color.FromArgb(0, 104, 96);
    readonly Color error = Color.FromArgb(162, 56, 20);
    readonly TextBox folder = new TextBox();
    readonly ProgressBar bar = new ProgressBar();
    readonly Label heading, info, counter, elapsed;
    readonly Button change, confirm, cancel;
    readonly TextBox detail = new TextBox();
    readonly LinkLabel logLink = new LinkLabel();
    readonly Stopwatch clock = new Stopwatch();
    readonly Timer timer = new Timer();
    readonly StreamWriter reply = new StreamWriter(Console.OpenStandardOutput(), Encoding.ASCII) { AutoFlush = true };
    string state = "starting", logPath;
    bool responded, invalidKey;

    Label Caption(int x, int y, int width, int height, string text, float size, Color color, bool bold)
    {
        var l = new Label { Text = text, Font = new Font("Microsoft YaHei UI", size, bold ? FontStyle.Bold : FontStyle.Regular),
            ForeColor = color, TextAlign = ContentAlignment.MiddleLeft, AutoEllipsis = true, UseMnemonic = false };
        l.SetBounds(x,y,width,height);
        Controls.Add(l);
        return l;
    }
    Button ActionButton(int x, int y, int w, string text, bool primary, EventHandler action)
    {
        var b = new Button { Text=text, FlatStyle=FlatStyle.Flat, Cursor=Cursors.Hand, Enabled=false,
            BackColor=primary ? accent : Color.White, ForeColor=primary ? Color.White : ink, UseMnemonic=false };
        b.FlatAppearance.BorderColor = primary ? accent : Color.FromArgb(193,204,212);
        b.SetBounds(x,y,w,38);
        b.Click += action; Controls.Add(b); return b;
    }
    DailyWindow()
    {
        Text = "闪客快打7 · 每日包安装";
        StartPosition = FormStartPosition.CenterScreen;
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        KeyPreview = true;
        BackColor = Color.FromArgb(248,250,252);
        Font = new Font("Microsoft YaHei UI",10);
        AutoScaleMode = AutoScaleMode.None;
        ClientSize = new Size(706,484);
        Caption(28,15,640,27,"CF7   /   闪客快打7     ·     每日更新    __VERSION__",10,accent,true);
        heading = Caption(26,49,652,44,"正在查找 Steam 游戏目录",16,ink,true);
        info = Caption(28,96,650,33,"正在准备安装，请稍候。",10,muted,false);
        Caption(28,136,645,26,"游戏根目录",9,muted,true);
        folder.SetBounds(30,170,526,30);folder.ReadOnly=true;folder.Font = new Font("Segoe UI",10);
        folder.AccessibleName="游戏根目录"; Controls.Add(folder);
        folder.TextChanged += delegate {
            if (state!="ready") return;
            invalidKey=false;
            info.ForeColor=muted;
            info.Text="目录已更改。请核对游戏根目录，按回车或点击“开始安装”确认。";
        };
        change=ActionButton(566,164,110,"浏览…",false,Browse);
        counter=Caption(28,212,457,28,"尚未开始",10,ink,true);
        elapsed=Caption(483,212,195,28,"",10,muted,false);
        elapsed.TextAlign=ContentAlignment.MiddleRight;
        bar.SetBounds(30,248,646,10); Controls.Add(bar);
        detail.SetBounds(30,274,646,117);
        detail.Multiline=true;detail.ReadOnly=true;detail.BorderStyle=BorderStyle.None;
        detail.BackColor=BackColor;detail.ForeColor=ink;detail.ScrollBars=ScrollBars.Vertical;
        detail.AccessibleName="安装详情";Controls.Add(detail);
        logLink.SetBounds(30,419,190,32); logLink.LinkColor=accent;logLink.Text="查看安装日志";
        logLink.Enabled=false; logLink.TextAlign=ContentAlignment.MiddleLeft;
        logLink.LinkClicked += delegate {
            try { Process.Start(Path.Combine(Environment.SystemDirectory,"notepad.exe"),"\"" + logPath + "\""); }
            catch { detail.Text = logPath; }
        };
        Controls.Add(logLink);
        cancel=ActionButton(389,416,104,"取消 (N)",false,delegate { Respond(""); });
        confirm=ActionButton(505,416,171,"开始安装 (Y)",true,delegate { if (state=="done") Close(); else Submit(); });
        FormClosing += delegate(object sender,FormClosingEventArgs e) {
            if (e.CloseReason!=CloseReason.UserClosing || state=="done") return;
            e.Cancel=true;
            if (state=="ready") Respond("");
            else info.Text="请等待当前操作完成，避免中断文件更新。";
        };
        timer.Interval=500;
        timer.Tick += delegate { if(clock.IsRunning) elapsed.Text="已用 "+clock.Elapsed.ToString(@"mm\:ss"); };
        timer.Start();
        Shown += async delegate { await Listen(); };
        FormClosed += delegate {timer.Dispose();};
    }
    void Browse(object sender, EventArgs args)
    {
        using (var d = new FolderBrowserDialog {Description="选择包含 CrazyFlasher7StandAloneStarter.exe 的游戏根目录",ShowNewFolderButton=false}) {
            if (Directory.Exists(folder.Text)) d.SelectedPath=folder.Text;
            if(d.ShowDialog(this)==DialogResult.OK) {folder.Text=d.SelectedPath;confirm.Focus();}
        }
    }
    protected override bool ProcessCmdKey(ref Message msg, Keys keys)
    {
        if (state=="ready") {
            if (keys==Keys.Enter && invalidKey) { invalidKey=false;info.Text="未开始安装。回车或 Y 开始，M 更换目录，N 取消。";return true; }
            if (keys==Keys.Escape) { Respond(""); return true; }
            if (keys==Keys.Enter && !cancel.Focused && !change.Focused && !logLink.Focused) { Submit(); return true; }
            if (!folder.Focused) {
                var letter=keys & ~Keys.Shift;
                if (letter==Keys.Y) {Submit();return true;}
                if (letter==Keys.N) {Respond("");return true;}
                if (letter==Keys.M) {invalidKey=false;folder.Focus();folder.SelectAll();info.ForeColor=muted;info.Text="请粘贴游戏根目录，或点击右侧的“浏览”。";return true;}
                if ((int)letter>=(int)Keys.A && (int)letter<=(int)Keys.Z) {
                    invalidKey=true;info.ForeColor=error;info.Text="未识别按键。请按 Y 开始、M 更换目录或 N 取消。";return true;
                }
            }
        }
        if(state=="done" && (keys==Keys.Enter || keys==Keys.Escape)) { Close();return true; }
        return base.ProcessCmdKey(ref msg,keys);
    }
    void Submit()
    {
        if(state!="ready")return;
        string dir=folder.Text.Trim().Trim('"');
        try {
            if (Path.IsPathRooted(dir) && File.Exists(Path.Combine(dir,"CrazyFlasher7StandAloneStarter.exe"))) {
                dir=Path.GetFullPath(dir);
                folder.Text=dir;
                Respond(dir);return;
            }
        } catch (Exception) { }
        folder.Focus();folder.SelectAll();
        info.ForeColor=error;info.Text="目录无效，请选择包含游戏 EXE 的根目录，不要选择 resources。";
    }
    void Respond(string dir)
    {
        if(state!="ready" || responded)return;
        responded=true;state="busy";confirm.Enabled=cancel.Enabled=change.Enabled=false;
        folder.ReadOnly=true;folder.Select(0,0);detail.Clear();
        cancel.Visible=confirm.Visible=false;
        heading.Text=dir.Length>0 ? "已确认，正在准备安装" : "正在取消";
        info.Text="请保持窗口打开，不要启动游戏或重复安装。";info.ForeColor=muted;
        clock.Start();
        try { reply.WriteLine(dir.Length>0 ? "OK "+Convert.ToBase64String(Encoding.UTF8.GetBytes(dir)) : "CANCEL"); }
        catch (IOException) { End("error","无法连接安装程序，请检查日志。"); }
    }
    void End(string outcome,string message)
    {
        state="done";clock.Stop();timer.Stop();
        bool ok=outcome=="ok", cancelled=outcome=="cancel";
        bar.Style=ProgressBarStyle.Continuous;bar.Value=ok?100:0;
        heading.Text=ok?"更新完成":(cancelled?"已取消":"未能完成安装");
        if (!ok && !cancelled) {
            if (message.Contains("回滚未完成")) heading.Text="更新失败 · 仍有文件需要恢复";
            else if (message.Contains("本次改动已回滚")) heading.Text="更新失败 · 已还原本次改动";
            else if (message.Contains("已有安装程序")) heading.Text="安装器已在运行";
            else if (message.Contains("配套终端正在运行")) heading.Text="请先退出游戏和终端";
            else if (message.Contains("尚未完整解压")) heading.Text="请先完整解压安装包";
            else if (message.Contains("当前安装包路径：")) heading.Text="安装包路径位置不当 · 请挪到独立文件夹";
        }
        heading.ForeColor=ok?accent:(cancelled?ink:error);
        info.Text=ok?"已通过文件核验和启动器自检，可以从 Steam 启动游戏。":
            (cancelled?"游戏文件未改动。":"请查看下方原因和恢复状态。");
        counter.Text=ok?"全部 5 项检查通过":(cancelled?"安装未开始":"已停止");
        elapsed.Text="用时 "+clock.Elapsed.ToString(@"mm\:ss");
        detail.Text=message.Replace("\r\n","\n").Replace("\n","\r\n"); detail.SelectionStart=0;detail.ScrollToCaret();
        confirm.Text="关闭";confirm.Visible=true;confirm.Enabled=true;cancel.Visible=false;change.Enabled=false;folder.ReadOnly=true;
        if (string.IsNullOrEmpty(folder.Text)) folder.Text="未选择目录";
        confirm.Focus();
    }
    async Task Listen()
    {
        try {
            using (var input = new StreamReader(Console.OpenStandardInput(),Encoding.ASCII)) {
                string line;
                while ((line=await input.ReadLineAsync())!=null) {
                    int at=line.IndexOf(' ');
                    if(at<0) continue;
                    var key=line.Substring(0,at);
                    var value=Encoding.UTF8.GetString(Convert.FromBase64String(line.Substring(at+1)));
                    if(key=="log") {logPath=value;logLink.Enabled=true;}
                    else if(key=="target") {
                        folder.Text=value;folder.ReadOnly=false;state="ready";heading.Text="准备更新";
                        info.Text="回车或 Y 开始，M 更换目录，N 取消。请先退出游戏和终端。";
                        detail.Text="将更新 resources、启动组件和配套终端，保留存档与个人设置。\r\n\r\n安装可能需要几分钟。相同文件跳过写入，完成后仍会逐项核验。";
                        confirm.Enabled=cancel.Enabled=change.Enabled=true;Activate();confirm.Focus();
                        if(value.Length==0) { info.Text="未找到 Steam 安装目录。请粘贴目录或点击“浏览”。";folder.Focus(); }
                    } else if(key=="stage") {
                        heading.Text=value;counter.Text="正在处理…";bar.Style=ProgressBarStyle.Marquee;
                    } else if(key=="note") {
                        detail.AppendText(value+Environment.NewLine);
                        if(value.Contains("正在恢复")) { heading.Text="正在恢复安装前的文件";heading.ForeColor=error; }
                    } else if(key=="progress") {
                        var p=value.Split('|'); int total=int.Parse(p[2]),done=int.Parse(p[1]);
                        if(total>0) {
                            int percent=(int)(100L*done/total);
                            bar.Style=ProgressBarStyle.Continuous;bar.Value=percent;
                            counter.Text=String.Format("{0}    {1:N0} / {2:N0}    {3}%",p[0],done,total,percent);
                        } else { bar.Style=ProgressBarStyle.Marquee;counter.Text=p[0]+(done>0?"   "+done.ToString("N0")+" 项":""); }
                    } else if(key=="ok" || key=="cancel" || key=="error") {End(key,value);return;}
                }
            }
        } catch(Exception ex) { End("error",ex.Message);return; }
        End("error","安装进程意外退出。请检查日志，保留可能存在的备份目录。");
    }
    [STAThread]
    public static void Main()
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new DailyWindow());
    }
}
