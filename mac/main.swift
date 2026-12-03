// C64 Paint — casca nativa para macOS (AppKit + WKWebView)
// Compilar com ./build.sh (requer as Command Line Tools do Xcode).

import Cocoa
import WebKit

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKUIDelegate, NSWindowDelegate {
    var window: NSWindow!
    var webView: WKWebView!
    var titleObservation: NSKeyValueObservation?
    var pageReady = false
    var pendingOpen: [URL] = []

    // Criado no código de nível superior (main.swift), fora do MainActor.
    nonisolated override init() { super.init() }

    // MARK: Inicialização
    func applicationDidFinishLaunching(_ notification: Notification) {
        let config = WKWebViewConfiguration()
        config.userContentController.add(self, name: "saveFile")
        config.userContentController.add(self, name: "ready")
        config.userContentController.add(self, name: "openFile")
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        webView = WKWebView(frame: .zero, configuration: config)
        webView.uiDelegate = self

        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1360, height: 860),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable],
                          backing: .buffered, defer: false)
        window.title = "C64 Paint"
        window.minSize = NSSize(width: 900, height: 600)
        window.backgroundColor = NSColor(calibratedRed: 0.12, green: 0.12, blue: 0.14, alpha: 1)
        window.contentView = webView
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("C64PaintMain")
        window.makeKeyAndOrderFront(nil)

        titleObservation = webView.observe(\.title, options: [.new]) { [weak self] wv, _ in
            guard let t = wv.title, !t.isEmpty else { return }
            DispatchQueue.main.async {
                self?.window.title = t
                self?.window.isDocumentEdited = t.contains("•")
            }
        }

        let web = Bundle.main.resourceURL!.appendingPathComponent("web")
        webView.loadFileURL(web.appendingPathComponent("index.html"), allowingReadAccessTo: web)

        buildMenu()
        NSApp.activate(ignoringOtherApps: true)
    }

    // "Abrir com…" / arrastar arquivo para o ícone do Dock
    func application(_ application: NSApplication, open urls: [URL]) {
        if pageReady { urls.forEach(openInPage) } else { pendingOpen += urls }
    }
    func openInPage(_ url: URL) {
        guard let data = try? Data(contentsOf: url) else { return }
        js("App.openBytes(\(jsString(url.lastPathComponent)), \(jsString(data.base64EncodedString())))")
    }

    // MARK: Fechar com alterações não salvas
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard pageReady else { return .terminateNow }
        webView.evaluateJavaScript("App.isDirty()") { result, _ in
            guard (result as? Bool) == true else { sender.reply(toApplicationShouldTerminate: true); return }
            let alert = NSAlert()
            alert.messageText = "Há alterações não salvas."
            alert.informativeText = "Deseja sair mesmo assim? As alterações serão perdidas."
            alert.addButton(withTitle: "Sair sem salvar")
            alert.addButton(withTitle: "Cancelar")
            alert.alertStyle = .warning
            alert.beginSheetModal(for: self.window) { r in
                sender.reply(toApplicationShouldTerminate: r == .alertFirstButtonReturn)
            }
        }
        return .terminateLater
    }
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }

    // MARK: Ponte JS → nativo
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if message.name == "ready" {
            pageReady = true
            pendingOpen.forEach(openInPage); pendingOpen = []
            return
        }
        if message.name == "openFile" { nativeOpen(); return }
        guard message.name == "saveFile",
              let body = message.body as? [String: Any],
              let name = body["name"] as? String,
              let b64 = body["data"] as? String,
              let data = Data(base64Encoded: b64) else { return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = name
        panel.canCreateDirectories = true
        panel.isExtensionHidden = false
        panel.beginSheetModal(for: window) { response in
            guard response == .OK, let url = panel.url else { return }
            do {
                try data.write(to: url, options: .atomic)
                self.js("App.saved(\(self.jsString(url.lastPathComponent)))")
            } catch {
                NSAlert(error: error).beginSheetModal(for: self.window)
            }
        }
    }

    // Abrir arquivo com o painel nativo e entregar os bytes à página
    func nativeOpen() {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.message = "Koala (.koa/.kla), Art Studio (.art), PNG ou JPG"
        panel.beginSheetModal(for: window) { r in
            if r == .OK, let url = panel.url { self.openInPage(url) }
        }
    }

    // <input type=file> → NSOpenPanel
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = false
        panel.canChooseDirectories = false
        panel.message = "Koala (.koa/.kla), Art Studio (.art), PNG ou JPG"
        panel.beginSheetModal(for: window) { r in completionHandler(r == .OK ? panel.urls : nil) }
    }
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = NSAlert(); a.messageText = message; a.addButton(withTitle: "OK")
        a.beginSheetModal(for: window) { _ in completionHandler() }
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = NSAlert(); a.messageText = message
        a.addButton(withTitle: "OK"); a.addButton(withTitle: "Cancelar")
        a.beginSheetModal(for: window) { r in completionHandler(r == .alertFirstButtonReturn) }
    }

    // MARK: Utilidades
    func js(_ code: String) { webView.evaluateJavaScript(code, completionHandler: nil) }
    func jsString(_ s: String) -> String {
        let data = try! JSONSerialization.data(withJSONObject: [s])
        let arr = String(data: data, encoding: .utf8)!
        return String(arr.dropFirst().dropLast())
    }

    // MARK: Menus
    @objc func runCommand(_ sender: NSMenuItem) {
        guard let c = sender.representedObject as? String else { return }
        if c == "open" { nativeOpen() } else { js("App.cmd('\(c)')") }
    }
    func item(_ title: String, _ cmd: String, _ key: String, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
        let it = NSMenuItem(title: title, action: #selector(runCommand(_:)), keyEquivalent: key)
        it.keyEquivalentModifierMask = mods
        it.representedObject = cmd
        it.target = self
        return it
    }
    func buildMenu() {
        let main = NSMenu()

        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "Sobre o C64 Paint", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Ocultar C64 Paint", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Sair do C64 Paint", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        addSubmenu(main, "C64 Paint", appMenu)

        let file = NSMenu(title: "Arquivo")
        file.addItem(item("Nova tela…", "new", "n"))
        file.addItem(item("Abrir…", "open", "o"))
        file.addItem(.separator())
        file.addItem(item("Salvar (Koala / Art Studio)…", "save", "s"))
        file.addItem(item("Exportar PNG…", "export", "e"))
        file.addItem(.separator())
        file.addItem(item("Converter modo (multicolor ⇄ hi-res)…", "convertmode", ""))
        file.addItem(.separator())
        file.addItem(withTitle: "Fechar", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        addSubmenu(main, "Arquivo", file)

        let edit = NSMenu(title: "Editar")
        edit.addItem(item("Desfazer", "undo", "z"))
        edit.addItem(item("Refazer", "redo", "z", [.command, .shift]))
        edit.addItem(.separator())
        edit.addItem(item("Recortar", "cut", "x"))
        edit.addItem(item("Copiar", "copy", "c"))
        edit.addItem(item("Colar como pincel", "paste", "v"))
        edit.addItem(item("Selecionar tudo", "selectall", "a"))
        addSubmenu(main, "Editar", edit)

        let viewM = NSMenu(title: "Visualizar")
        viewM.addItem(item("Aumentar zoom", "zoomin", "="))
        viewM.addItem(item("Diminuir zoom", "zoomout", "-"))
        viewM.addItem(.separator())
        viewM.addItem(item("Grade de pixels", "grid", "g", [.command, .option]))
        viewM.addItem(item("Grade de blocos", "cellgrid", "g", [.command, .shift]))
        viewM.addItem(.separator())
        viewM.addItem(withTitle: "Tela cheia", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
            .keyEquivalentModifierMask = [.command, .control]
        addSubmenu(main, "Visualizar", viewM)

        let win = NSMenu(title: "Janela")
        win.addItem(withTitle: "Minimizar", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        win.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        addSubmenu(main, "Janela", win)
        NSApp.windowsMenu = win

        NSApp.mainMenu = main
    }
    func addSubmenu(_ main: NSMenu, _ title: String, _ sub: NSMenu) {
        let it = NSMenuItem(title: title, action: nil, keyEquivalent: "")
        it.submenu = sub
        main.addItem(it)
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
