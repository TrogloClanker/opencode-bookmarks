// One operation, no caller-supplied path or SQL. Only the v1 bookmark store is
// written to stdout, which OpenCode collects directly into the review dialog.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "sqlite3.h"

#ifdef _WIN32
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#endif

enum { MISSING = 2, UNREADABLE = 3, TOO_LARGE = 4 };
// Process.RunAsync caps combined stdout and stderr at 16 MiB.
enum { MAX_BYTES = 16 * 1024 * 1024 };

static char *legacy_path(void) {
    const char *suffix = "ai.opencode.desktop/drafts.sqlite";
#ifdef _WIN32
    // The user's profile path need not be representable in the ANSI code page.
    const wchar_t *base = _wgetenv(L"APPDATA");
    if (!base || !*base) return NULL;
    int n = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, base, -1, NULL, 0, NULL, NULL);
    if (!n) return NULL;
    char *utf8 = sqlite3_malloc(n);
    if (!utf8) return NULL;
    char *path = NULL;
    if (WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, base, -1, utf8, n, NULL, NULL))
        path = sqlite3_mprintf("%s/%s", utf8, suffix);
    sqlite3_free(utf8);
    return path;
#else
    const char *home = getenv("HOME");
#ifdef __APPLE__
    const char *folder = "Library/Application Support";
#else
    const char *config = getenv("XDG_CONFIG_HOME");
    if (config && *config == '/') return sqlite3_mprintf("%s/%s", config, suffix);
    const char *folder = ".config";
#endif
    if (!home || *home != '/') return NULL;
    return sqlite3_mprintf("%s/%s/%s", home, folder, suffix);
#endif
}

static int exists(const char *path, const char *suffix) {
    sqlite3_vfs *vfs = sqlite3_vfs_find(NULL);
    char *name = sqlite3_mprintf("%s%s", path, suffix);
    int found = 0;
    if (!name || !vfs || vfs->xAccess(vfs, name, SQLITE_ACCESS_EXISTS, &found) != SQLITE_OK)
        found = -1;
    sqlite3_free(name);
    return found;
}

// Avoid creating -wal/-shm files for a closed WAL database. When there is a
// journal, SQLite must use normal read locks and include committed WAL pages.
static char *readonly_path(const char *path) {
    if (exists(path, "-wal") || exists(path, "-journal"))
        return sqlite3_mprintf("%s", path);
    sqlite3_str *uri = sqlite3_str_new(NULL);
    sqlite3_str_appendall(uri, "file:");
    for (const char *p = path; *p; ++p) {
        if (*p == '%' || *p == '?' || *p == '#')
            sqlite3_str_appendf(uri, "%%%02X", (unsigned char)*p);
        else
            sqlite3_str_appendchar(uri, 1, *p);
    }
    sqlite3_str_appendall(uri, "?immutable=1");
    return sqlite3_str_finish(uri);
}

static int read_store(sqlite3 *db) {
    const char *sql = "SELECT value FROM main.state WHERE name='opencode.global.dat'"
                      " AND key='plugin.opencode-response-bookmarks.bookmarks'";
    sqlite3_db_config(db, SQLITE_DBCONFIG_DEFENSIVE, 1, NULL);
    sqlite3_db_config(db, SQLITE_DBCONFIG_ENABLE_VIEW, 0, NULL);
    sqlite3_limit(db, SQLITE_LIMIT_LENGTH, MAX_BYTES + 1024);
    sqlite3_busy_timeout(db, 1000);
    sqlite3_stmt *stmt = NULL;
    if (sqlite3_prepare_v2(db, sql, -1, &stmt, NULL) != SQLITE_OK) return UNREADABLE;
    int rc = sqlite3_step(stmt);
    int result = UNREADABLE;
    if (rc == SQLITE_DONE) result = MISSING;
    if (rc == SQLITE_TOOBIG) result = TOO_LARGE;
    if (rc == SQLITE_ROW && sqlite3_column_type(stmt, 0) == SQLITE_TEXT) {
        const unsigned char *text = sqlite3_column_text(stmt, 0);
        int n = sqlite3_column_bytes(stmt, 0);
        if (n > MAX_BYTES) result = TOO_LARGE;
        else if (text && n > 0 && fwrite(text, 1, n, stdout) == (size_t)n && fflush(stdout) == 0)
            result = 0;
    }
    sqlite3_finalize(stmt);
    return result;
}

int main(int argc, char **argv) {
    if (argc != 2 || strcmp(argv[1], "--read-v1") != 0) return 1;
#ifdef _WIN32
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    char *path = legacy_path();
    if (!path) return UNREADABLE;
    int found = exists(path, "");
    char *name = found == 1 ? readonly_path(path) : NULL;
    sqlite3_free(path);
    if (!name) return found == 0 ? MISSING : UNREADABLE;
    sqlite3 *db = NULL;
    int rc = sqlite3_open_v2(name, &db, SQLITE_OPEN_READONLY | SQLITE_OPEN_URI, NULL);
    sqlite3_free(name);
    int result = rc == SQLITE_OK ? read_store(db) : UNREADABLE;
    sqlite3_close(db);
    return result;
}
