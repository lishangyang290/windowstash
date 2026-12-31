// Test-only WebKit SPI selects a temporary data directory, never the app's store.
#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <sys/stat.h>
@interface _WKWebsiteDataStoreConfiguration : NSObject
- (instancetype)initWithDirectory:(NSURL *)directory;
@end
@interface WKWebsiteDataStore (StorageTest)
- (instancetype)_initWithConfiguration:(_WKWebsiteDataStoreConfiguration *)configuration;
@end

@interface StorageTest : NSObject <WKNavigationDelegate, WKScriptMessageHandler, WKURLSchemeHandler>
@property(nonatomic, strong) NSString *directory;
@property(nonatomic, strong) NSString *script;
@property(nonatomic, strong) WKWebView *webview;
@property(nonatomic, strong) NSData *page;
@property BOOL loaded;
@end
@implementation StorageTest
- (void)webView:(WKWebView *)view startURLSchemeTask:(id<WKURLSchemeTask>)task {
    [task didReceiveResponse:[[NSHTTPURLResponse alloc] initWithURL:task.request.URL statusCode:200 HTTPVersion:@"HTTP/1.1" headerFields:@{@"Content-Type": @"text/html; charset=utf-8"}]];
    [task didReceiveData:self.page]; [task didFinish];
}
- (void)webView:(WKWebView *)view stopURLSchemeTask:(id<WKURLSchemeTask>)task {}
- (void)phase:(NSString *)phase {
    fprintf(stderr, "[storage-test] %s\n", phase.UTF8String); fflush(stderr);
}
- (void)webView:(WKWebView *)view didCommitNavigation:(WKNavigation *)navigation {
    [self phase:@"navigation-committed"];
}
- (void)webView:(WKWebView *)view didFinishNavigation:(WKNavigation *)navigation {
    self.loaded = YES;
    [self phase:@"navigation-finished; evaluating-script"];
    [view evaluateJavaScript:self.script completionHandler:^(id result, NSError *error) {
        if (error) { fprintf(stderr, "[storage-test] script-error %s %ld\n", error.domain.UTF8String, (long)error.code); exit(1); }
        [self phase:@"script-evaluated"];
    }];
}
- (void)webView:(WKWebView *)view didFailProvisionalNavigation:(WKNavigation *)navigation withError:(NSError *)error {
    fprintf(stderr, "[storage-test] navigation-error %s %ld\n", error.domain.UTF8String, (long)error.code); exit(1);
}
- (void)webViewWebContentProcessDidTerminate:(WKWebView *)view {
    [self phase:@"web-content-process-terminated"]; exit(1);
}
- (void)userContentController:(WKUserContentController *)controller didReceiveScriptMessage:(WKScriptMessage *)message {
    if ([message.name isEqual:@"pause"]) {
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, [message.body longLongValue] * NSEC_PER_MSEC), dispatch_get_main_queue(), ^{
            [self.webview evaluateJavaScript:@"window.__storageResume(); void 0;" completionHandler:^(id result, NSError *error) {
                if (error) { [self phase:@"native-timer-resume-failed"]; exit(1); }
            }];
        });
        return;
    }
    NSMutableDictionary *result = [message.body mutableCopy];
    unsigned long long total = 0, allocated = 0, wal = 0, localWal = 0, idbWal = 0;
    NSDirectoryEnumerator *files = [[NSFileManager defaultManager] enumeratorAtPath:self.directory];
    for (NSString *file in files) {
        NSDictionary *attributes = [[NSFileManager defaultManager] attributesOfItemAtPath:[self.directory stringByAppendingPathComponent:file] error:nil];
        if ([attributes[NSFileType] isEqual:NSFileTypeRegular]) {
            unsigned long long size = [attributes[NSFileSize] unsignedLongLongValue];
            total += size; if ([file hasSuffix:@"-wal"]) wal += size;
            if ([file.lastPathComponent isEqual:@"localstorage.sqlite3-wal"]) localWal += size;
            if ([file.lastPathComponent isEqual:@"IndexedDB.sqlite3-wal"]) idbWal += size;
            struct stat info;
            if (lstat([self.directory stringByAppendingPathComponent:file].fileSystemRepresentation, &info) == 0) allocated += info.st_blocks * 512;
        }
    }
    result[@"diskBytes"] = @(total); result[@"allocatedBytes"] = @(allocated); result[@"walBytes"] = @(wal);
    result[@"localStorageWalBytes"] = @(localWal); result[@"indexedDBWalBytes"] = @(idbWal);
    NSData *json = [NSJSONSerialization dataWithJSONObject:result options:0 error:nil];
    puts([[NSString alloc] initWithData:json encoding:NSUTF8StringEncoding].UTF8String); fflush(stdout);
    if ([result[@"done"] boolValue]) {
        if (![result[@"ok"] boolValue]) exit(1);
        [self phase:@"terminating-normally"];
        [NSApp terminate:nil];
    }
}
@end

int main(int argc, const char *argv[]) {
    @autoreleasepool {
        if (argc != 4 && argc != 5) return 2;
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyProhibited];
        StorageTest *test = [StorageTest new];
        [test phase:@"application-initialized"];
        NSBundle *webkit = [NSBundle bundleForClass:WKWebView.class];
        [test phase:[NSString stringWithFormat:@"WebKit %@ (%@)", [webkit objectForInfoDictionaryKey:@"CFBundleShortVersionString"], [webkit objectForInfoDictionaryKey:@"CFBundleVersion"]]];
        test.directory = @(argv[1]);
        test.script = [NSString stringWithContentsOfFile:@(argv[3]) encoding:NSUTF8StringEncoding error:nil];
        _WKWebsiteDataStoreConfiguration *store = [[_WKWebsiteDataStoreConfiguration alloc] initWithDirectory:[NSURL fileURLWithPath:test.directory isDirectory:YES]];
        WKWebViewConfiguration *configuration = [WKWebViewConfiguration new];
        // This runner has no window. Keep async tasks running for storage tests;
        // the optional probe retains the default policy to reproduce suspension.
        BOOL suspensionProbe = argc == 5 && strcmp(argv[4], "--suspend-probe") == 0;
        BOOL tauriProbe = argc == 5 && strcmp(argv[4], "--tauri-probe") == 0;
        if (!suspensionProbe) configuration.preferences.inactiveSchedulingPolicy = WKInactiveSchedulingPolicyNone;
        [test phase:!suspensionProbe ? @"scheduling-policy-none (test-only)" : @"scheduling-policy-default (suspension-probe)"];
        configuration.websiteDataStore = [[WKWebsiteDataStore alloc] _initWithConfiguration:store];
        [test phase:@"temporary-data-store-created"];
        [configuration.userContentController addScriptMessageHandler:test name:@"result"];
        [configuration.userContentController addScriptMessageHandler:test name:@"pause"];
        if (tauriProbe) {
            test.page = [NSData dataWithContentsOfFile:@(argv[2])];
            [configuration setURLSchemeHandler:test forURLScheme:@"tauri"];
        }
        test.webview = [[WKWebView alloc] initWithFrame:NSMakeRect(0, 0, 360, 500) configuration:configuration];
        test.webview.navigationDelegate = test;
        [test phase:@"webview-created; loading-file"];
        NSURL *page = [NSURL fileURLWithPath:@(argv[2])];
        if (tauriProbe) [test.webview loadRequest:[NSURLRequest requestWithURL:[NSURL URLWithString:@"tauri://localhost/index.html"]]];
        else [test.webview loadFileURL:page allowingReadAccessToURL:[page URLByDeletingLastPathComponent]];
        dispatch_after(dispatch_time(DISPATCH_TIME_NOW, 10 * NSEC_PER_SEC), dispatch_get_main_queue(), ^{
            if (!test.loaded) { puts("{\"error\":\"webkit_page_did_not_load\"}"); exit(1); }
        });
        [NSApp run];
    }
}
