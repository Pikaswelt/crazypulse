using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading.Tasks;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Media.Imaging;
using Microsoft.Win32;

namespace CrazyPulseInstaller
{
    public class Program
    {
        [STAThread]
        public static void Main(string[] args)
        {
            string payloadPath = null;
            string uninstallDir = null;
            string installDirOverride = null;
            bool autoUpdate = false;

            for (int i = 0; i < args.Length; i++)
            {
                if (args[i] == "--payload" && i + 1 < args.Length)
                {
                    payloadPath = args[++i];
                }
                else if (args[i] == "--uninstall" && i + 1 < args.Length)
                {
                    uninstallDir = args[++i];
                }
                else if (args[i] == "--install-dir" && i + 1 < args.Length)
                {
                    installDirOverride = args[++i];
                }
                else if (args[i] == "--auto-update" || args[i] == "/S")
                {
                    autoUpdate = true;
                }
            }

            if (string.IsNullOrEmpty(payloadPath))
            {
                string localPayload = Path.Combine(
                    AppDomain.CurrentDomain.BaseDirectory,
                    "CrazyPulse-payload.zip"
                );
                if (File.Exists(localPayload))
                {
                    payloadPath = localPayload;
                }
            }

            var app = new Application();
            app.ShutdownMode = ShutdownMode.OnMainWindowClose;
            var win = new InstallerWindow(payloadPath, uninstallDir, installDirOverride, autoUpdate);
            app.Run(win);
        }
    }

    public class InstallerWindow : Window
    {
        private const string AppVersion = "2.0.11";
        private const string AppName = "CrazyPulse";

        private readonly string _payloadPath;
        private readonly string _uninstallDir;
        private readonly bool _isUninstallMode;
        private readonly bool _autoUpdate;

        private string _installDir;
        private TextBox _pathBox;
        private CheckBox _chkDesktop;
        private CheckBox _chkStartMenu;
        private CheckBox _chkLaunch;

        private Border _leftCard;
        private Border _lightWash;
        private Border _darkScrim;
        private Border _taglinePill;
        private TextBlock _brandCrazyRun;
        private Border _versionPill;
        private Button _minBtn;
        private Button _closeBtn;

        private Grid _pageSetup;
        private Grid _pageRunningWarn;
        private Grid _pageDone;
        private Grid _cinematicProgressLayer;

        private ColumnDefinition _fillCol;
        private ColumnDefinition _emptyCol;
        private TextBlock _progressHeadline;
        private TextBlock _progressPctText;
        private TextBlock _progressStatusText;
        private TextBlock _doneTitleText;
        private TextBlock _doneSubText;
        private Button _launchAfterBtn;
        private System.Windows.Shapes.Path _ecgPath;

        private bool _installing = false;

        public InstallerWindow(string payloadPath, string uninstallDir, string installDirOverride = null, bool autoUpdate = false)
        {
            _payloadPath = payloadPath;
            _uninstallDir = uninstallDir;
            _isUninstallMode = !string.IsNullOrEmpty(uninstallDir);
            _autoUpdate = autoUpdate;

            _installDir = !string.IsNullOrEmpty(installDirOverride)
                ? installDirOverride
                : Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Programs",
                    AppName
                );

            Title = _isUninstallMode ? "Uninstall CrazyPulse" : "CrazyPulse Installer";
            Width = 880;
            Height = 540;
            WindowStartupLocation = WindowStartupLocation.CenterScreen;
            WindowStyle = WindowStyle.None;
            AllowsTransparency = true;
            Background = Brushes.Transparent;
            ResizeMode = ResizeMode.NoResize;

            try
            {
                Icon = LoadEmbeddedBitmap("icon.png");
            }
            catch { }

            BuildUi();
            Loaded += (_, __) =>
            {
                StartEcgAnimation();
                if (_autoUpdate && !_isUninstallMode)
                {
                    StartAutoUpdateFlow();
                }
            };
        }

        private BitmapImage LoadEmbeddedBitmap(string resourceName)
        {
            var asm = Assembly.GetExecutingAssembly();
            Stream stream = asm.GetManifestResourceStream(resourceName);
            if (stream == null) return null;
            var bmp = new BitmapImage();
            bmp.BeginInit();
            bmp.CacheOption = BitmapCacheOption.OnLoad;
            bmp.StreamSource = stream;
            bmp.EndInit();
            bmp.Freeze();
            stream.Dispose();
            return bmp;
        }

        private static Color Hex(string hex)
        {
            return (Color)ColorConverter.ConvertFromString(hex);
        }

        private static SolidColorBrush BrushHex(string hex, byte alpha = 255)
        {
            Color c = Hex(hex);
            c.A = alpha;
            var b = new SolidColorBrush(c);
            b.Freeze();
            return b;
        }

        private void BuildUi()
        {
            var outerPad = new Grid { Margin = new Thickness(16) };

            var shell = new Border
            {
                CornerRadius = new CornerRadius(22),
                Background = BrushHex("#F7F5FF"),
                BorderBrush = BrushHex("#7C3AED", 70),
                BorderThickness = new Thickness(1.2),
                ClipToBounds = true,
                Effect = new DropShadowEffect
                {
                    BlurRadius = 28,
                    ShadowDepth = 6,
                    Opacity = 0.28,
                    Color = Hex("#3B0764"),
                },
            };

            shell.SizeChanged += (_, __) =>
            {
                shell.Clip = new RectangleGeometry(
                    new Rect(0, 0, shell.ActualWidth, shell.ActualHeight),
                    22,
                    22
                );
            };

            var rootGrid = new Grid();

            // Full-bleed Hero Anime Background extending seamlessly under top window controls
            var heroBmp = LoadEmbeddedBitmap("menu-hero.png");
            if (heroBmp != null)
            {
                var bgImg = new Image
                {
                    Source = heroBmp,
                    Stretch = Stretch.UniformToFill,
                    HorizontalAlignment = HorizontalAlignment.Right,
                    VerticalAlignment = VerticalAlignment.Bottom,
                };
                rootGrid.Children.Add(bgImg);
            }

            // Luminous left-to-right wash matching MainMenuScreen
            _lightWash = new Border
            {
                Background = new LinearGradientBrush(
                    new GradientStopCollection
                    {
                        new GradientStop(Color.FromArgb(244, 249, 247, 255), 0.0),
                        new GradientStop(Color.FromArgb(224, 249, 247, 255), 0.42),
                        new GradientStop(Color.FromArgb(130, 249, 247, 255), 0.66),
                        new GradientStop(Color.FromArgb(15, 249, 247, 255), 1.0),
                    },
                    new Point(0, 0.4),
                    new Point(1, 0.6)
                ),
                IsHitTestVisible = false,
            };
            rootGrid.Children.Add(_lightWash);

            // Bottom cinematic scrim for Installing state (matching .dl-bottom-scrim)
            _darkScrim = new Border
            {
                Visibility = Visibility.Collapsed,
                Background = new LinearGradientBrush(
                    new GradientStopCollection
                    {
                        new GradientStop(Color.FromArgb(25, 24, 14, 48), 0.0),
                        new GradientStop(Color.FromArgb(75, 24, 14, 48), 0.42),
                        new GradientStop(Color.FromArgb(205, 24, 14, 48), 0.72),
                        new GradientStop(Color.FromArgb(245, 24, 14, 48), 1.0),
                    },
                    new Point(0.5, 0),
                    new Point(0.5, 1)
                ),
                IsHitTestVisible = false,
            };
            rootGrid.Children.Add(_darkScrim);

            // Skewed Lavender Ribbons matching .menu-ribbon
            var ribbon1 = new Border
            {
                Width = 76,
                HorizontalAlignment = HorizontalAlignment.Left,
                Margin = new Thickness(-22, -40, 0, -40),
                RenderTransform = new SkewTransform(-20, 0),
                Background = new LinearGradientBrush(
                    Color.FromArgb(55, 167, 139, 250),
                    Color.FromArgb(6, 196, 181, 253),
                    90
                ),
                IsHitTestVisible = false,
            };
            var ribbon2 = new Border
            {
                Width = 20,
                HorizontalAlignment = HorizontalAlignment.Left,
                Margin = new Thickness(70, -40, 0, -40),
                RenderTransform = new SkewTransform(-20, 0),
                Background = new LinearGradientBrush(
                    Color.FromArgb(34, 124, 58, 237),
                    Color.FromArgb(4, 167, 139, 250),
                    90
                ),
                IsHitTestVisible = false,
            };
            rootGrid.Children.Add(ribbon1);
            rootGrid.Children.Add(ribbon2);

            // Content overlay: seamless draggable topbar + body
            var mainStack = new Grid();
            mainStack.RowDefinitions.Add(new RowDefinition { Height = new GridLength(54) });
            mainStack.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

            var topBar = new Grid { Background = Brushes.Transparent };
            topBar.MouseLeftButtonDown += (_, e) =>
            {
                if (e.LeftButton == MouseButtonState.Pressed) DragMove();
            };

            var brandStack = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(26, 0, 0, 0),
            };

            var iconBmp = LoadEmbeddedBitmap("icon.png");
            if (iconBmp != null)
            {
                brandStack.Children.Add(new Image
                {
                    Source = iconBmp,
                    Width = 30,
                    Height = 30,
                    Margin = new Thickness(0, 0, 10, 0),
                    VerticalAlignment = VerticalAlignment.Center,
                });
            }

            var titleInline = new TextBlock
            {
                FontSize = 19,
                FontWeight = FontWeights.ExtraBold,
                VerticalAlignment = VerticalAlignment.Center,
            };
            _brandCrazyRun = new TextBlock { Text = "Crazy", Foreground = BrushHex("#221D38") };
            titleInline.Inlines.Add(new System.Windows.Documents.Run("Crazy") { Foreground = BrushHex("#221D38") });
            titleInline.Inlines.Add(new System.Windows.Documents.Run("Pulse") { Foreground = BrushHex("#7C3AED") });
            brandStack.Children.Add(titleInline);

            _versionPill = new Border
            {
                Margin = new Thickness(12, 0, 0, 0),
                Padding = new Thickness(9, 3, 9, 3),
                CornerRadius = new CornerRadius(99),
                Background = BrushHex("#7C3AED", 24),
                BorderBrush = BrushHex("#7C3AED", 65),
                BorderThickness = new Thickness(1),
                VerticalAlignment = VerticalAlignment.Center,
                Child = new TextBlock
                {
                    Text = _isUninstallMode ? "UNINSTALL" : ("v" + AppVersion),
                    FontSize = 10,
                    FontWeight = FontWeights.Bold,
                    Foreground = BrushHex("#6D28D9"),
                },
            };
            brandStack.Children.Add(_versionPill);
            topBar.Children.Add(brandStack);

            // Window Controls
            var winControls = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                HorizontalAlignment = HorizontalAlignment.Right,
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(0, 0, 18, 0),
            };
            _minBtn = CreateHeaderIconButton("—", () => WindowState = WindowState.Minimized);
            _closeBtn = CreateHeaderIconButton("✕", () =>
            {
                if (!_installing) Close();
            });
            winControls.Children.Add(_minBtn);
            winControls.Children.Add(_closeBtn);
            topBar.Children.Add(winControls);

            Grid.SetRow(topBar, 0);
            mainStack.Children.Add(topBar);

            // Body Area
            var bodyContainer = new Grid
            {
                Margin = new Thickness(26, 4, 26, 24),
            };
            Grid.SetRow(bodyContainer, 1);

            _leftCard = new Border
            {
                Width = 468,
                HorizontalAlignment = HorizontalAlignment.Left,
                VerticalAlignment = VerticalAlignment.Center,
                CornerRadius = new CornerRadius(20),
                Background = BrushHex("#FFFFFF", 222),
                BorderBrush = BrushHex("#7C3AED", 50),
                BorderThickness = new Thickness(1.2),
                Padding = new Thickness(26, 22, 26, 22),
                Effect = new DropShadowEffect
                {
                    BlurRadius = 24,
                    ShadowDepth = 4,
                    Opacity = 0.12,
                    Color = Hex("#4C1D95"),
                },
            };

            var cardPages = new Grid();
            _pageSetup = BuildSetupPage();
            _pageRunningWarn = BuildRunningWarningPage();
            _pageDone = BuildDonePage();

            _pageRunningWarn.Visibility = Visibility.Collapsed;
            _pageDone.Visibility = Visibility.Collapsed;

            cardPages.Children.Add(_pageSetup);
            cardPages.Children.Add(_pageRunningWarn);
            cardPages.Children.Add(_pageDone);

            _leftCard.Child = cardPages;
            bodyContainer.Children.Add(_leftCard);

            // Full-width CrazyPulse Cinematic Progress Layer (hidden until Install starts)
            _cinematicProgressLayer = BuildCinematicProgressLayer();
            _cinematicProgressLayer.Visibility = Visibility.Collapsed;
            bodyContainer.Children.Add(_cinematicProgressLayer);

            // Subtle Tagline Bottom-Right
            _taglinePill = new Border
            {
                HorizontalAlignment = HorizontalAlignment.Right,
                VerticalAlignment = VerticalAlignment.Bottom,
                Padding = new Thickness(12, 6, 12, 6),
                CornerRadius = new CornerRadius(99),
                Background = BrushHex("#180E30", 145),
                BorderBrush = BrushHex("#E9D5FF", 75),
                BorderThickness = new Thickness(1),
                Child = new TextBlock
                {
                    Text = "RHYTHM • PLAY • ENJOY",
                    FontSize = 10,
                    FontWeight = FontWeights.Bold,
                    Foreground = BrushHex("#F5F3FF"),
                },
            };
            bodyContainer.Children.Add(_taglinePill);

            mainStack.Children.Add(bodyContainer);
            rootGrid.Children.Add(mainStack);
            shell.Child = rootGrid;
            outerPad.Children.Add(shell);
            Content = outerPad;
        }

        private UIElement CreateEcgElement()
        {
            var canvas = new Canvas { Width = 140, Height = 28, Margin = new Thickness(0, 0, 0, 8) };
            _ecgPath = new System.Windows.Shapes.Path
            {
                Data = Geometry.Parse("M 0,15 L 34,15 L 44,4 L 54,25 L 64,2 L 74,22 L 82,15 L 140,15"),
                StrokeThickness = 2.4,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                StrokeLineJoin = PenLineJoin.Round,
                Stroke = new LinearGradientBrush(
                    new GradientStopCollection
                    {
                        new GradientStop(Hex("#C4B5FD"), 0),
                        new GradientStop(Hex("#7C3AED"), 0.5),
                        new GradientStop(Hex("#EC4899"), 1),
                    },
                    new Point(0, 0.5),
                    new Point(1, 0.5)
                ),
            };
            canvas.Children.Add(_ecgPath);
            return canvas;
        }

        private void StartEcgAnimation()
        {
            if (_ecgPath == null) return;
            var anim = new DoubleAnimation
            {
                From = 0.55,
                To = 1.0,
                Duration = TimeSpan.FromSeconds(1.1),
                AutoReverse = true,
                RepeatBehavior = RepeatBehavior.Forever,
            };
            _ecgPath.BeginAnimation(OpacityProperty, anim);
        }

        private Grid BuildSetupPage()
        {
            var g = new Grid();
            var stack = new StackPanel();

            stack.Children.Add(CreateEcgElement());

            stack.Children.Add(new TextBlock
            {
                Text = _isUninstallMode ? "Uninstall CrazyPulse" : "Install CrazyPulse",
                FontSize = 24,
                FontWeight = FontWeights.ExtraBold,
                Foreground = BrushHex("#221D38"),
                Margin = new Thickness(0, 0, 0, 5),
            });

            stack.Children.Add(new TextBlock
            {
                Text = _isUninstallMode
                    ? "Remove CrazyPulse from this PC. Your downloaded beatmaps in AppData stay untouched."
                    : "Minimalist anime rhythm game with YouTube music videos & P2P multiplayer.",
                FontSize = 12.5,
                Foreground = BrushHex("#655E82"),
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 0, 0, 18),
            });

            if (!_isUninstallMode)
            {
                stack.Children.Add(new TextBlock
                {
                    Text = "INSTALL LOCATION",
                    FontSize = 10.5,
                    FontWeight = FontWeights.Bold,
                    Foreground = BrushHex("#7C3AED"),
                    Margin = new Thickness(0, 0, 0, 6),
                });

                var pathRow = new Grid { Margin = new Thickness(0, 0, 0, 16) };
                pathRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                pathRow.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

                _pathBox = new TextBox
                {
                    Text = _installDir,
                    Height = 36,
                    Padding = new Thickness(10, 7, 10, 7),
                    FontSize = 12,
                    Foreground = BrushHex("#221D38"),
                    Background = Brushes.White,
                    BorderBrush = BrushHex("#7C3AED", 75),
                    BorderThickness = new Thickness(1.2),
                    VerticalContentAlignment = VerticalAlignment.Center,
                };
                _pathBox.TextChanged += (_, __) => _installDir = _pathBox.Text.Trim();
                Grid.SetColumn(_pathBox, 0);

                var browseBtn = CreateSecondaryButton("Browse...", () =>
                {
                    using (var dlg = new System.Windows.Forms.FolderBrowserDialog())
                    {
                        dlg.Description = "Choose CrazyPulse installation folder";
                        dlg.SelectedPath = _installDir;
                        if (dlg.ShowDialog() == System.Windows.Forms.DialogResult.OK)
                        {
                            _installDir = dlg.SelectedPath;
                            if (!_installDir.EndsWith(AppName, StringComparison.OrdinalIgnoreCase))
                            {
                                _installDir = Path.Combine(_installDir, AppName);
                            }
                            _pathBox.Text = _installDir;
                        }
                    }
                });
                browseBtn.Margin = new Thickness(8, 0, 0, 0);
                browseBtn.Height = 36;
                Grid.SetColumn(browseBtn, 1);

                pathRow.Children.Add(_pathBox);
                pathRow.Children.Add(browseBtn);
                stack.Children.Add(pathRow);

                _chkDesktop = CreateOptionCheck("Create Desktop shortcut", true);
                _chkStartMenu = CreateOptionCheck("Create Start Menu shortcut", true);
                _chkLaunch = CreateOptionCheck("Launch CrazyPulse after install", true);
                stack.Children.Add(_chkDesktop);
                stack.Children.Add(_chkStartMenu);
                stack.Children.Add(_chkLaunch);
            }
            else
            {
                stack.Children.Add(new Border
                {
                    CornerRadius = new CornerRadius(12),
                    Background = BrushHex("#7C3AED", 18),
                    BorderBrush = BrushHex("#7C3AED", 50),
                    BorderThickness = new Thickness(1),
                    Padding = new Thickness(12),
                    Margin = new Thickness(0, 4, 0, 20),
                    Child = new TextBlock
                    {
                        Text = "Target folder: " + _uninstallDir,
                        FontSize = 12,
                        Foreground = BrushHex("#221D38"),
                        TextWrapping = TextWrapping.Wrap,
                    },
                });
            }

            var actionRow = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                HorizontalAlignment = HorizontalAlignment.Right,
                Margin = new Thickness(0, 18, 0, 0),
            };
            var cancelBtn = CreateSecondaryButton("Cancel", () => Close());
            cancelBtn.Margin = new Thickness(0, 0, 10, 0);
            var primaryBtn = CreatePrimaryButton(
                _isUninstallMode ? "Uninstall Now" : "Install CrazyPulse",
                () => OnPrimaryActionClicked()
            );
            actionRow.Children.Add(cancelBtn);
            actionRow.Children.Add(primaryBtn);
            stack.Children.Add(actionRow);

            g.Children.Add(stack);
            return g;
        }

        private Grid BuildRunningWarningPage()
        {
            var g = new Grid();
            var stack = new StackPanel { VerticalAlignment = VerticalAlignment.Center };

            stack.Children.Add(new TextBlock
            {
                Text = "CrazyPulse is currently open",
                FontSize = 21,
                FontWeight = FontWeights.ExtraBold,
                Foreground = BrushHex("#221D38"),
                Margin = new Thickness(0, 0, 0, 8),
            });

            stack.Children.Add(new TextBlock
            {
                Text = "A running CrazyPulse window was detected. Close it to update files, or go back and keep playing.",
                FontSize = 13,
                Foreground = BrushHex("#655E82"),
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 0, 0, 22),
            });

            var row = new StackPanel { Orientation = Orientation.Horizontal, HorizontalAlignment = HorizontalAlignment.Right };
            var backBtn = CreateSecondaryButton("Keep Playing", () =>
            {
                _pageRunningWarn.Visibility = Visibility.Collapsed;
                _pageSetup.Visibility = Visibility.Visible;
            });
            backBtn.Margin = new Thickness(0, 0, 10, 0);

            var closeAndInstallBtn = CreatePrimaryButton("Close Game & Install", () =>
            {
                foreach (var proc in Process.GetProcessesByName("CrazyPulse"))
                {
                    try { proc.Kill(); proc.WaitForExit(3000); } catch { }
                }
                _pageRunningWarn.Visibility = Visibility.Collapsed;
                StartInstallFlow();
            });

            row.Children.Add(backBtn);
            row.Children.Add(closeAndInstallBtn);
            stack.Children.Add(row);

            g.Children.Add(stack);
            return g;
        }

        private Grid BuildCinematicProgressLayer()
        {
            // Matches CrazyPulse's .dl-cinematic-stage & .dl-pulse-bar-row
            var g = new Grid { VerticalAlignment = VerticalAlignment.Bottom, Margin = new Thickness(0, 0, 0, 14) };
            var stack = new StackPanel
            {
                HorizontalAlignment = HorizontalAlignment.Stretch,
                VerticalAlignment = VerticalAlignment.Bottom,
            };

            _progressHeadline = new TextBlock
            {
                Text = _isUninstallMode ? "Removing CrazyPulse..." : "Installing CrazyPulse...",
                FontSize = 26,
                FontWeight = FontWeights.SemiBold,
                FontStyle = FontStyles.Italic,
                Foreground = Brushes.White,
                HorizontalAlignment = HorizontalAlignment.Center,
                Margin = new Thickness(0, 0, 0, 12),
                Effect = new DropShadowEffect
                {
                    BlurRadius = 16,
                    ShadowDepth = 2,
                    Opacity = 0.85,
                    Color = Hex("#2E1065"),
                },
            };
            stack.Children.Add(_progressHeadline);

            // Flanking ECG lines + Glowing Capsule Progress Bar + Percentage
            var barRow = new Grid { Margin = new Thickness(10, 0, 10, 10) };
            barRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            barRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(430) });
            barRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(54) });
            barRow.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var ecgLeft = new System.Windows.Shapes.Path
            {
                Data = Geometry.Parse("M 0,18 L 42,18 L 54,5 L 64,31 L 74,2 L 84,28 L 93,18 L 155,18"),
                StrokeThickness = 2.2,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                StrokeLineJoin = PenLineJoin.Round,
                VerticalAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Right,
                Margin = new Thickness(0, 0, 12, 0),
                Stroke = new LinearGradientBrush(
                    new GradientStopCollection
                    {
                        new GradientStop(Color.FromArgb(30, 233, 213, 255), 0),
                        new GradientStop(Color.FromArgb(230, 192, 132, 252), 0.6),
                        new GradientStop(Color.FromArgb(245, 255, 255, 255), 1),
                    },
                    new Point(0, 0.5),
                    new Point(1, 0.5)
                ),
                Effect = new DropShadowEffect { BlurRadius = 10, ShadowDepth = 0, Color = Hex("#C084FC"), Opacity = 0.85 },
            };
            Grid.SetColumn(ecgLeft, 0);
            barRow.Children.Add(ecgLeft);

            // Capsule Track (.dl-bar-capsule)
            var capsule = new Border
            {
                Height = 14,
                VerticalAlignment = VerticalAlignment.Center,
                CornerRadius = new CornerRadius(7),
                Background = BrushHex("#FFFFFF", 46),
                BorderBrush = BrushHex("#E9D5FF", 150),
                BorderThickness = new Thickness(1.4),
                ClipToBounds = true,
                Effect = new DropShadowEffect
                {
                    BlurRadius = 18,
                    ShadowDepth = 0,
                    Opacity = 0.45,
                    Color = Hex("#8B5CF6"),
                },
            };

            var trackGrid = new Grid();
            _fillCol = new ColumnDefinition { Width = new GridLength(5, GridUnitType.Star) };
            _emptyCol = new ColumnDefinition { Width = new GridLength(95, GridUnitType.Star) };
            trackGrid.ColumnDefinitions.Add(_fillCol);
            trackGrid.ColumnDefinitions.Add(_emptyCol);

            var glowFill = new Border
            {
                CornerRadius = new CornerRadius(7),
                Background = new LinearGradientBrush(
                    new GradientStopCollection
                    {
                        new GradientStop(Hex("#A855F7"), 0.0),
                        new GradientStop(Hex("#E9D5FF"), 0.55),
                        new GradientStop(Hex("#FFFFFF"), 1.0),
                    },
                    new Point(0, 0.5),
                    new Point(1, 0.5)
                ),
                Effect = new DropShadowEffect
                {
                    BlurRadius = 16,
                    ShadowDepth = 0,
                    Opacity = 0.95,
                    Color = Hex("#E9D5FF"),
                },
            };
            Grid.SetColumn(glowFill, 0);
            trackGrid.Children.Add(glowFill);
            capsule.Child = trackGrid;
            Grid.SetColumn(capsule, 1);
            barRow.Children.Add(capsule);

            _progressPctText = new TextBlock
            {
                Text = "0%",
                FontSize = 16,
                FontWeight = FontWeights.ExtraBold,
                Foreground = Brushes.White,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
                Effect = new DropShadowEffect { BlurRadius = 12, ShadowDepth = 2, Color = Hex("#2E1065"), Opacity = 0.9 },
            };
            Grid.SetColumn(_progressPctText, 2);
            barRow.Children.Add(_progressPctText);

            var ecgRight = new System.Windows.Shapes.Path
            {
                Data = Geometry.Parse("M 0,18 L 52,18 L 62,8 L 72,32 L 82,3 L 92,29 L 103,18 L 155,18"),
                StrokeThickness = 2.2,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                StrokeLineJoin = PenLineJoin.Round,
                VerticalAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Left,
                Margin = new Thickness(8, 0, 0, 0),
                Stroke = new LinearGradientBrush(
                    new GradientStopCollection
                    {
                        new GradientStop(Color.FromArgb(245, 255, 255, 255), 0),
                        new GradientStop(Color.FromArgb(230, 192, 132, 252), 0.4),
                        new GradientStop(Color.FromArgb(30, 233, 213, 255), 1),
                    },
                    new Point(0, 0.5),
                    new Point(1, 0.5)
                ),
                Effect = new DropShadowEffect { BlurRadius = 10, ShadowDepth = 0, Color = Hex("#C084FC"), Opacity = 0.85 },
            };
            Grid.SetColumn(ecgRight, 3);
            barRow.Children.Add(ecgRight);

            stack.Children.Add(barRow);

            _progressStatusText = new TextBlock
            {
                Text = "Preparing...",
                FontSize = 13,
                FontWeight = FontWeights.SemiBold,
                Foreground = BrushHex("#F5F3FF", 235),
                HorizontalAlignment = HorizontalAlignment.Center,
                TextTrimming = TextTrimming.CharacterEllipsis,
                Effect = new DropShadowEffect { BlurRadius = 10, ShadowDepth = 2, Color = Hex("#180E30"), Opacity = 0.9 },
            };
            stack.Children.Add(_progressStatusText);

            g.Children.Add(stack);
            return g;
        }

        private Grid BuildDonePage()
        {
            var g = new Grid();
            var stack = new StackPanel { VerticalAlignment = VerticalAlignment.Center };

            var checkBadge = new Border
            {
                Width = 48,
                Height = 48,
                CornerRadius = new CornerRadius(24),
                HorizontalAlignment = HorizontalAlignment.Left,
                Margin = new Thickness(0, 0, 0, 14),
                Background = new LinearGradientBrush(Hex("#6D28D9"), Hex("#A855F7"), 45),
                Child = new TextBlock
                {
                    Text = "✓",
                    FontSize = 24,
                    FontWeight = FontWeights.Bold,
                    Foreground = Brushes.White,
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center,
                },
            };
            stack.Children.Add(checkBadge);

            _doneTitleText = new TextBlock
            {
                Text = "CrazyPulse v" + AppVersion + " Installed!",
                FontSize = 23,
                FontWeight = FontWeights.ExtraBold,
                Foreground = BrushHex("#221D38"),
                Margin = new Thickness(0, 0, 0, 6),
            };
            stack.Children.Add(_doneTitleText);

            _doneSubText = new TextBlock
            {
                Text = "All files and shortcuts are ready.",
                FontSize = 13,
                Foreground = BrushHex("#655E82"),
                TextWrapping = TextWrapping.Wrap,
                Margin = new Thickness(0, 0, 0, 22),
            };
            stack.Children.Add(_doneSubText);

            var row = new StackPanel
            {
                Orientation = Orientation.Horizontal,
                HorizontalAlignment = HorizontalAlignment.Right,
            };

            var closeBtn = CreateSecondaryButton("Finish", () => Close());
            closeBtn.Margin = new Thickness(0, 0, 10, 0);
            row.Children.Add(closeBtn);

            if (!_isUninstallMode)
            {
                _launchAfterBtn = CreatePrimaryButton("Launch CrazyPulse", () =>
                {
                    LaunchInstalledApp();
                    Close();
                });
                row.Children.Add(_launchAfterBtn);
            }

            stack.Children.Add(row);
            g.Children.Add(stack);
            return g;
        }

        private CheckBox CreateOptionCheck(string label, bool isChecked)
        {
            return new CheckBox
            {
                Content = label,
                IsChecked = isChecked,
                FontSize = 12.5,
                FontWeight = FontWeights.SemiBold,
                Foreground = BrushHex("#221D38"),
                Margin = new Thickness(0, 0, 0, 7),
            };
        }

        private Button CreateHeaderIconButton(string glyph, Action onClick)
        {
            var btn = new Button
            {
                Content = glyph,
                Width = 30,
                Height = 30,
                Margin = new Thickness(6, 0, 0, 0),
                FontSize = 13,
                FontWeight = FontWeights.Bold,
                Foreground = BrushHex("#221D38"),
                Background = BrushHex("#FFFFFF", 185),
                BorderBrush = BrushHex("#7C3AED", 45),
                BorderThickness = new Thickness(1),
                Cursor = Cursors.Hand,
            };
            btn.Template = CreateRoundedButtonTemplate(9);
            btn.Click += (_, __) => onClick();
            return btn;
        }

        private Button CreatePrimaryButton(string label, Action onClick)
        {
            var btn = new Button
            {
                Content = label,
                Height = 40,
                Padding = new Thickness(20, 0, 20, 0),
                FontSize = 13.5,
                FontWeight = FontWeights.Bold,
                Foreground = Brushes.White,
                Background = new LinearGradientBrush(Hex("#5B21B6"), Hex("#9333EA"), 15),
                BorderThickness = new Thickness(0),
                Cursor = Cursors.Hand,
            };
            btn.Template = CreateRoundedButtonTemplate(11);
            btn.Click += (_, __) => onClick();
            return btn;
        }

        private Button CreateSecondaryButton(string label, Action onClick)
        {
            var btn = new Button
            {
                Content = label,
                Height = 40,
                Padding = new Thickness(16, 0, 16, 0),
                FontSize = 13,
                FontWeight = FontWeights.SemiBold,
                Foreground = BrushHex("#221D38"),
                Background = BrushHex("#FFFFFF", 220),
                BorderBrush = BrushHex("#7C3AED", 70),
                BorderThickness = new Thickness(1),
                Cursor = Cursors.Hand,
            };
            btn.Template = CreateRoundedButtonTemplate(11);
            btn.Click += (_, __) => onClick();
            return btn;
        }

        private ControlTemplate CreateRoundedButtonTemplate(double radius)
        {
            var tpl = new ControlTemplate(typeof(Button));
            var borderFactory = new FrameworkElementFactory(typeof(Border));
            borderFactory.SetValue(Border.CornerRadiusProperty, new CornerRadius(radius));
            borderFactory.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(Button.BackgroundProperty));
            borderFactory.SetValue(Border.BorderBrushProperty, new TemplateBindingExtension(Button.BorderBrushProperty));
            borderFactory.SetValue(Border.BorderThicknessProperty, new TemplateBindingExtension(Button.BorderThicknessProperty));
            borderFactory.SetValue(Border.PaddingProperty, new TemplateBindingExtension(Button.PaddingProperty));

            var cpFactory = new FrameworkElementFactory(typeof(ContentPresenter));
            cpFactory.SetValue(ContentPresenter.HorizontalAlignmentProperty, HorizontalAlignment.Center);
            cpFactory.SetValue(ContentPresenter.VerticalAlignmentProperty, VerticalAlignment.Center);
            borderFactory.AppendChild(cpFactory);

            tpl.VisualTree = borderFactory;
            return tpl;
        }

        private void EnterCinematicProgressMode(bool active)
        {
            _leftCard.Visibility = active ? Visibility.Collapsed : Visibility.Visible;
            _lightWash.Visibility = active ? Visibility.Collapsed : Visibility.Visible;
            _darkScrim.Visibility = active ? Visibility.Visible : Visibility.Collapsed;
            _taglinePill.Visibility = active ? Visibility.Collapsed : Visibility.Visible;
            _cinematicProgressLayer.Visibility = active ? Visibility.Visible : Visibility.Collapsed;
        }

        private async void StartAutoUpdateFlow()
        {
            _installing = true;
            EnterCinematicProgressMode(true);
            _progressHeadline.Text = "Updating CrazyPulse to v" + AppVersion + "...";
            SetProgress(3, "Waiting for CrazyPulse to close...");

            await Task.Run(() =>
            {
                for (int i = 0; i < 20; i++)
                {
                    var procs = Process.GetProcessesByName("CrazyPulse");
                    if (procs.Length == 0) break;
                    System.Threading.Thread.Sleep(200);
                }
                foreach (var proc in Process.GetProcessesByName("CrazyPulse"))
                {
                    try { proc.Kill(); proc.WaitForExit(2000); } catch { }
                }
            });

            if (_chkLaunch != null) _chkLaunch.IsChecked = true;
            StartInstallFlow();
        }

        private void OnPrimaryActionClicked()
        {
            if (_isUninstallMode)
            {
                StartUninstallFlow();
                return;
            }

            if (Process.GetProcessesByName("CrazyPulse").Length > 0)
            {
                _pageSetup.Visibility = Visibility.Collapsed;
                _pageRunningWarn.Visibility = Visibility.Visible;
                return;
            }

            StartInstallFlow();
        }

        private void SetProgress(int percent, string status)
        {
            Dispatcher.Invoke(() =>
            {
                int clamped = Math.Max(0, Math.Min(100, percent));
                int visualFill = Math.Max(4, clamped);
                _fillCol.Width = new GridLength(visualFill, GridUnitType.Star);
                _emptyCol.Width = new GridLength(Math.Max(0, 100 - visualFill), GridUnitType.Star);
                _progressPctText.Text = clamped + "%";
                _progressStatusText.Text = status;
            });
        }

        private async void StartInstallFlow()
        {
            if (string.IsNullOrEmpty(_payloadPath) || !File.Exists(_payloadPath))
            {
                MessageBox.Show("Installer payload not found.", "CrazyPulse Setup", MessageBoxButton.OK, MessageBoxImage.Error);
                return;
            }

            _installing = true;
            EnterCinematicProgressMode(true);
            SetProgress(5, "Preparing installation directory...");

            string targetDir = _installDir;
            bool makeDesktop = _chkDesktop != null && _chkDesktop.IsChecked == true;
            bool makeStart = _chkStartMenu != null && _chkStartMenu.IsChecked == true;
            bool launchAfter = _chkLaunch != null && _chkLaunch.IsChecked == true;

            try
            {
                await Task.Run(() =>
                {
                    Directory.CreateDirectory(targetDir);

                    using (ZipArchive archive = ZipFile.OpenRead(_payloadPath))
                    {
                        int total = Math.Max(1, archive.Entries.Count);
                        int done = 0;

                        foreach (var entry in archive.Entries)
                        {
                            string destPath = Path.GetFullPath(
                                Path.Combine(targetDir, entry.FullName)
                            );
                            if (!destPath.StartsWith(Path.GetFullPath(targetDir), StringComparison.OrdinalIgnoreCase))
                            {
                                continue;
                            }

                            if (string.IsNullOrEmpty(entry.Name))
                            {
                                Directory.CreateDirectory(destPath);
                            }
                            else
                            {
                                Directory.CreateDirectory(Path.GetDirectoryName(destPath));
                                entry.ExtractToFile(destPath, true);
                            }

                            done++;
                            if (done % 4 == 0 || done == total)
                            {
                                int pct = 8 + (int)((done / (double)total) * 78.0);
                                SetProgress(pct, "Extracting " + entry.Name + "...");
                            }
                        }
                    }

                    SetProgress(90, "Creating shortcuts...");
                    string exePath = Path.Combine(targetDir, "CrazyPulse.exe");
                    string uninstPath = Path.Combine(targetDir, "Uninstall-CrazyPulse.exe");
                    try
                    {
                        string selfExe = Process.GetCurrentProcess().MainModule.FileName;
                        File.Copy(selfExe, uninstPath, true);
                    }
                    catch { }

                    if (makeDesktop)
                    {
                        string desktopLnk = Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                            "CrazyPulse.lnk"
                        );
                        CreateShortcut(desktopLnk, exePath, targetDir, "CrazyPulse Rhythm Game");
                    }

                    if (makeStart)
                    {
                        string startPrograms = Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.StartMenu),
                            "Programs",
                            AppName
                        );
                        Directory.CreateDirectory(startPrograms);
                        CreateShortcut(
                            Path.Combine(startPrograms, "CrazyPulse.lnk"),
                            exePath,
                            targetDir,
                            "CrazyPulse Rhythm Game"
                        );
                        CreateShortcut(
                            Path.Combine(startPrograms, "Uninstall CrazyPulse.lnk"),
                            uninstPath,
                            targetDir,
                            "Uninstall CrazyPulse",
                            "--uninstall \"" + targetDir + "\""
                        );
                    }

                    SetProgress(96, "Registering CrazyPulse...");
                    RegisterUninstallEntry(targetDir, exePath, uninstPath);
                    SetProgress(100, "Done!");
                });

                _installing = false;
                EnterCinematicProgressMode(false);
                _pageSetup.Visibility = Visibility.Collapsed;
                _pageDone.Visibility = Visibility.Visible;
                _doneTitleText.Text = "CrazyPulse v" + AppVersion + " Installed!";
                _doneSubText.Text = "Installed cleanly to " + targetDir + ".";

                if (launchAfter)
                {
                    LaunchInstalledApp();
                    Close();
                }
            }
            catch (Exception ex)
            {
                _installing = false;
                EnterCinematicProgressMode(false);
                MessageBox.Show("Installation failed: " + ex.Message, "CrazyPulse Setup", MessageBoxButton.OK, MessageBoxImage.Error);
                _pageSetup.Visibility = Visibility.Visible;
            }
        }

        private async void StartUninstallFlow()
        {
            _installing = true;
            EnterCinematicProgressMode(true);
            SetProgress(20, "Closing CrazyPulse...");

            try
            {
                await Task.Run(() =>
                {
                    foreach (var proc in Process.GetProcessesByName("CrazyPulse"))
                    {
                        try { proc.Kill(); proc.WaitForExit(3000); } catch { }
                    }

                    SetProgress(55, "Removing shortcuts & registration...");
                    try
                    {
                        string desktopLnk = Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                            "CrazyPulse.lnk"
                        );
                        if (File.Exists(desktopLnk)) File.Delete(desktopLnk);

                        string startPrograms = Path.Combine(
                            Environment.GetFolderPath(Environment.SpecialFolder.StartMenu),
                            "Programs",
                            AppName
                        );
                        if (Directory.Exists(startPrograms)) Directory.Delete(startPrograms, true);

                        Registry.CurrentUser.DeleteSubKeyTree(
                            @"Software\Microsoft\Windows\CurrentVersion\Uninstall\CrazyPulse",
                            false
                        );
                    }
                    catch { }

                    SetProgress(85, "Removing program files...");
                    if (Directory.Exists(_uninstallDir))
                    {
                        foreach (string file in Directory.GetFiles(_uninstallDir, "*", SearchOption.AllDirectories))
                        {
                            try
                            {
                                if (!file.EndsWith("Uninstall-CrazyPulse.exe", StringComparison.OrdinalIgnoreCase))
                                {
                                    File.Delete(file);
                                }
                            }
                            catch { }
                        }
                        Process.Start(new ProcessStartInfo
                        {
                            FileName = "cmd.exe",
                            Arguments = "/c timeout /t 2 /nobreak >nul & rmdir /s /q \"" + _uninstallDir + "\"",
                            WindowStyle = ProcessWindowStyle.Hidden,
                            CreateNoWindow = true,
                        });
                    }
                    SetProgress(100, "Uninstalled!");
                });

                _installing = false;
                EnterCinematicProgressMode(false);
                _pageSetup.Visibility = Visibility.Collapsed;
                _pageDone.Visibility = Visibility.Visible;
                _doneTitleText.Text = "CrazyPulse Uninstalled";
                _doneSubText.Text = "Program files and shortcuts have been removed.";
            }
            catch (Exception ex)
            {
                _installing = false;
                EnterCinematicProgressMode(false);
                MessageBox.Show("Uninstall error: " + ex.Message, "CrazyPulse", MessageBoxButton.OK, MessageBoxImage.Error);
                Close();
            }
        }

        private void LaunchInstalledApp()
        {
            string exePath = Path.Combine(_installDir, "CrazyPulse.exe");
            if (File.Exists(exePath))
            {
                Process.Start(new ProcessStartInfo
                {
                    FileName = exePath,
                    WorkingDirectory = _installDir,
                    UseShellExecute = true,
                });
            }
        }

        private static void RegisterUninstallEntry(string installDir, string exePath, string uninstPath)
        {
            using (var key = Registry.CurrentUser.CreateSubKey(
                @"Software\Microsoft\Windows\CurrentVersion\Uninstall\CrazyPulse"
            ))
            {
                if (key == null) return;
                key.SetValue("DisplayName", AppName);
                key.SetValue("DisplayVersion", AppVersion);
                key.SetValue("Publisher", AppName);
                key.SetValue("InstallLocation", installDir);
                key.SetValue("DisplayIcon", exePath);
                key.SetValue("UninstallString", "\"" + uninstPath + "\" --uninstall \"" + installDir + "\"");
                key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
            }
        }

        private static void CreateShortcut(
            string shortcutPath,
            string targetPath,
            string workingDir,
            string description,
            string arguments = ""
        )
        {
            Type shellType = Type.GetTypeFromProgID("WScript.Shell");
            if (shellType == null) return;
            object shell = Activator.CreateInstance(shellType);
            try
            {
                object lnk = shellType.InvokeMember(
                    "CreateShortcut",
                    BindingFlags.InvokeMethod,
                    null,
                    shell,
                    new object[] { shortcutPath }
                );
                Type lnkType = lnk.GetType();
                lnkType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, lnk, new object[] { targetPath });
                lnkType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, lnk, new object[] { workingDir });
                lnkType.InvokeMember("Description", BindingFlags.SetProperty, null, lnk, new object[] { description });
                lnkType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, lnk, new object[] { targetPath + ",0" });
                if (!string.IsNullOrEmpty(arguments))
                {
                    lnkType.InvokeMember("Arguments", BindingFlags.SetProperty, null, lnk, new object[] { arguments });
                }
                lnkType.InvokeMember("Save", BindingFlags.InvokeMethod, null, lnk, null);
                Marshal.FinalReleaseComObject(lnk);
            }
            finally
            {
                Marshal.FinalReleaseComObject(shell);
            }
        }
    }
}
