using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace CF7Launcher.Guardian.Hud
{
    // A layer of the existing HUD. No separate HWND, focus, capture or pause
    // lease. Copy before acknowledging a frame so the browser cannot race Paint.
    internal sealed class StageMotionWidget : INativeHudWidget, INativeHudPointerSnapshot, IDisposable
    {
        internal const int Width = 1024, Height = 576, Bytes = Width * Height * 4;
        private readonly Func<Rectangle> _viewport;
        private byte[] _pixels;
        private Bitmap _bitmap;
        private Rectangle _bounds;
        internal int Paints { get; private set; }
        internal bool ContentPainted { get; private set; }
        internal bool MixedAlpha { get; private set; }
        internal StageMotionWidget(Control anchor)
        {
            var mapper = new FlashCoordinateMapper(anchor, Width, Height);
            _viewport = () => RightHudLayout.GetViewportRect(anchor, mapper);
        }
        internal StageMotionWidget(Func<Rectangle> viewport) { _viewport = viewport; }
        public Rectangle ScreenBounds => _bounds;
        public bool Visible => _bitmap != null && _bounds.Width > 0 && _bounds.Height > 0;
        public bool WantsAnimationTick => false;
        public event EventHandler BoundsOrVisibilityChanged;
        public event EventHandler RepaintRequested;
        public event EventHandler AnimationStateChanged { add { } remove { } }
        public void Tick(int deltaMs) { }
        private static readonly Rectangle HintBounds = new(352,506,320,34);
        // DefineButton2 hit state, including 128% and y=-20 on the AVP root.
        private static readonly RectangleF AvpButton = RectangleF.FromLTRB(465.664f,554.72f,558.336f,577.76f);
        private sealed record Target(string Instance, bool Skip);
        private Target _cover, _button, _down;
        private Action _skip;
        // UI 线程只为当前暂停影片接收 AS2 的提示。键盘钩子只读，不访问控件/位图。
        private volatile string _hint = "";
        internal bool AcceptsSkipKeys => !string.IsNullOrEmpty(_hint);
        internal bool HintShown { get; private set; }

        internal void Begin(string instance, bool paused, Action avpSkip)
        {
            Dispose();
            HintShown = false;
            ContentPainted = false;
            if (!paused) return;
            _cover = new Target(instance,false);
            _skip = avpSkip;
            if (_skip != null) _button = new Target(instance,true);
        }

        internal void SetHint(string hint)
        {
            if (_cover == null || _hint == hint) return;
            _hint = hint;
            _down = null;
            if (Visible) RepaintRequested?.Invoke(this,HudRepaintRegions.AuthoritativeWidget);
        }

        public object CapturePointerTarget(Point screen)
        {
            if (_cover == null || !Visible || !_bounds.Contains(screen)) return null;
            float x = (screen.X - _bounds.X) * (float)Width / _bounds.Width;
            float y = (screen.Y - _bounds.Y) * (float)Height / _bounds.Height;
            if (_button != null && AvpButton.Contains(x,y)) return _hint.Length > 0 ? _button : _cover;
            if (_hint.Length > 0 && HintBounds.Contains((int)x,(int)y)) return _cover;
            // A completely transparent part of a paused shot still exposes the underlying UI.
            return _pixels[((int)y * Width + (int)x) * 4 + 3] == 0 ? null : _cover;
        }

        public bool TryHitTest(Point screenPt) => CapturePointerTarget(screenPt) != null;
        public void OnMouseEvent(MouseEventArgs e, MouseEventKind kind)
        {
            if (kind == MouseEventKind.Cancel || kind == MouseEventKind.Leave) _down = null;
            if (e.Button != MouseButtons.Left) return;
            if (kind == MouseEventKind.Down) _down = (Target)CapturePointerTarget(e.Location);
            if (kind != MouseEventKind.Click) return;
            var pressed = _down;
            _down = null;
            if (pressed != null && pressed == _button && Equals(pressed,CapturePointerTarget(e.Location)))
                _skip?.Invoke();
        }

        internal void Present(Stream source)
        {
            bool first = _bitmap == null;
            if (first) {
                _pixels = GC.AllocateUninitializedArray<byte>(Bytes, pinned:true);
                _bitmap = new Bitmap(Width, Height, Width * 4, PixelFormat.Format32bppPArgb,
                    Marshal.UnsafeAddrOfPinnedArrayElement(_pixels, 0));
                Paints = 0;
                MixedAlpha = false;
            }
            source.ReadExactly(_pixels, 0, Bytes);
            if (!MixedAlpha) {
                bool clear=false, ink=false;
                for (int i=3; i<Bytes; i+=4*31) {
                    clear |= _pixels[i] < 255;
                    ink |= _pixels[i] > 0;
                    if (ink && clear) { MixedAlpha=true; break; }
                }
            }
            var next = _viewport();
            bool moved = _bounds != next;
            _bounds = next;
            if (first || moved) BoundsOrVisibilityChanged?.Invoke(this, EventArgs.Empty);
            // Already paced at 30Hz by the motion clock. A second 33ms
            // coalescing timer drops every other frame.
            else RepaintRequested?.Invoke(this, HudRepaintRegions.AuthoritativeWidget);
        }

        public void Paint(Graphics g, float dpr, Point hudOrigin)
        {
            if (!Visible) return;
            Rectangle rect = _bounds;
            rect.Offset(-hudOrigin.X, -hudOrigin.Y);
            var state = g.Save();
            try {
                g.CompositingMode = CompositingMode.SourceOver;
                g.InterpolationMode = InterpolationMode.Bilinear;
                g.DrawImage(_bitmap, rect, 0, 0, Width, Height, GraphicsUnit.Pixel);
                // Some timelines open on fully transparent frames. The HUD and skip text
                // do not count as movie content. Stop inspecting alpha on first ink.
                if (!ContentPainted) {
                    for (int i=3; i<Bytes; i+=4) {
                        if (_pixels[i]==0) continue;
                        ContentPainted=true;
                        break;
                    }
                }
                if (_hint.Length > 0 && ContentPainted) {
                    g.TranslateTransform(rect.X,rect.Y);
                    g.ScaleTransform(rect.Width / (float)Width,rect.Height / (float)Height);
                    using var shade = new SolidBrush(Color.FromArgb(166,0,0,0));
                    using var font = new Font("Microsoft YaHei UI",16,FontStyle.Bold,GraphicsUnit.Pixel);
                    using var format = new StringFormat {
                        Alignment=StringAlignment.Center, LineAlignment=StringAlignment.Center,
                        FormatFlags=StringFormatFlags.NoWrap, Trimming=StringTrimming.EllipsisCharacter
                    };
                    g.FillRectangle(shade,HintBounds);
                    g.DrawString(_hint,font,Brushes.White,HintBounds,format);
                    HintShown = true;
                }
                Paints++;
            } finally { g.Restore(state); }
        }

        public void Dispose()
        {
            _down = _cover = _button = null;
            _hint = "";
            _skip = null;
            if (_bitmap == null) return;
            _bitmap.Dispose();
            _bitmap = null;
            _pixels = null;
            _bounds = Rectangle.Empty;
            BoundsOrVisibilityChanged?.Invoke(this, EventArgs.Empty);
        }
    }
}
