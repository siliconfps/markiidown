import { describe, expect, test } from "bun:test";
import {
  buildKeysToDelete,
  buildRegisterCommands,
  buildUninstallEntryCommands,
  formatIconValue,
  isRegKeyEmpty,
  isUsableBackupValue,
  LEGACY_FOLDER_MENU_KEYS,
  MARKIIDOWN_BACKUP_KEY,
  MARKIIDOWN_DOCUMENT_CLASS,
  MARKIIDOWN_PUBLISHER,
  MARKIIDOWN_SOFTWARE_KEY,
  MARKIIDOWN_UNINSTALL_KEY,
  parseApplicationKeysFromSearch,
  parseRegDefaultValue,
  parseRegNamedValue,
  parseRegSubkeys,
} from "../src/windows-registry.ts";

const EXE = "C:\\Users\\Teste\\AppData\\Local\\MarkiiDown\\markiidown.exe";
const ICON = `"C:\\Users\\Teste\\AppData\\Local\\MarkiiDown\\markiidown.ico"`;

function commandData(commands: string[][], keySuffix: string): string | undefined {
  const command = commands.find((cmd) => cmd[2]?.endsWith(keySuffix) && cmd[3] === "/ve");
  if (!command) return undefined;
  const dataIndex = command.indexOf("/d");
  return dataIndex >= 0 ? command[dataIndex + 1] : undefined;
}

describe("buildRegisterCommands", () => {
  const commands = buildRegisterCommands({ exePath: EXE, iconValue: ICON, appKeyName: "markiidown.exe" });

  test("Novo arquivo no Desktop recebe a pasta (%V) com --new, nunca --edit solto", () => {
    expect(commandData(commands, "DesktopBackground\\shell\\MarkiiDownNew\\command")).toBe(
      `"${EXE}" "%V\\novo.md" --new`
    );
  });

  test("Novo arquivo no fundo de pastas e sobre pastas usa --new com caminho", () => {
    expect(commandData(commands, "Directory\\Background\\shell\\MarkiiDownNew\\command")).toBe(
      `"${EXE}" "%V\\novo.md" --new`
    );
    expect(commandData(commands, "Directory\\shell\\MarkiiDownNew\\command")).toBe(
      `"${EXE}" "%1\\novo.md" --new`
    );
  });

  test("nenhum comando --new/--edit é registrado sem caminho de alvo", () => {
    for (const command of commands) {
      const dataIndex = command.indexOf("/d");
      const data = dataIndex >= 0 ? command[dataIndex + 1] : "";
      if (data === undefined) continue;
      if (data.includes("--new") || data.includes("--edit")) {
        expect(data).toMatch(/%1|%V/);
      }
    }
  });

  test("pastas mostram só \"Novo arquivo\", sem o antigo \"Abrir pasta\"", () => {
    const registeredKeys = commands.map((cmd) => cmd[2]);
    for (const legacyKey of LEGACY_FOLDER_MENU_KEYS) {
      expect(registeredKeys.some((key) => key === legacyKey || key.startsWith(`${legacyKey}\\`))).toBe(false);
    }
    expect(commands.some((cmd) => cmd.includes("Abrir pasta com MarkiiDown"))).toBe(false);
  });

  test("valores de ícone vão quotados para suportar espaços no caminho", () => {
    const iconCommands = commands.filter((cmd) => cmd[3] === "/v" && cmd[4] === "Icon");
    expect(iconCommands.length).toBeGreaterThan(0);
    for (const cmd of iconCommands) {
      expect(cmd[cmd.indexOf("/d") + 1].startsWith('"')).toBe(true);
    }
    const defaultIcons = commands.filter((cmd) => cmd[2]?.endsWith("DefaultIcon"));
    expect(defaultIcons.length).toBeGreaterThan(0);
    for (const cmd of defaultIcons) {
      expect(cmd[cmd.indexOf("/d") + 1].startsWith('"')).toBe(true);
    }
  });

  test("usa a classe de documento e o nome do executável instalados", () => {
    expect(MARKIIDOWN_DOCUMENT_CLASS).toBe("MarkiiDown.Document");
    expect(commandData(commands, "Classes\\.md")).toBe(MARKIIDOWN_DOCUMENT_CLASS);
    expect(commandData(commands, "Applications\\markiidown.exe\\shell\\open\\command")).toBe(
      `"${EXE}" "%1"`
    );
  });
});

describe("buildKeysToDelete", () => {
  test("cobre todas as chaves criadas, incluindo a de backups", () => {
    const keys = buildKeysToDelete(["markiidown.exe"]);
    for (const expected of [
      "HKCU\\Software\\Classes\\*\\shell\\MarkiiDown",
      "HKCU\\Software\\Classes\\.md\\ShellNew",
      "HKCU\\Software\\Classes\\.markdown\\ShellNew",
      `HKCU\\Software\\Classes\\${MARKIIDOWN_DOCUMENT_CLASS}`,
      "HKCU\\Software\\Classes\\Directory\\shell\\MarkiiDown",
      "HKCU\\Software\\Classes\\Directory\\shell\\MarkiiDownNew",
      "HKCU\\Software\\Classes\\Directory\\Background\\shell\\MarkiiDown",
      "HKCU\\Software\\Classes\\Directory\\Background\\shell\\MarkiiDownNew",
      "HKCU\\Software\\Classes\\DesktopBackground\\shell\\MarkiiDown",
      "HKCU\\Software\\Classes\\DesktopBackground\\shell\\MarkiiDownNew",
      "HKCU\\Software\\Classes\\Applications\\markiidown.exe",
      MARKIIDOWN_SOFTWARE_KEY,
    ]) {
      expect(keys).toContain(expected);
    }
  });

  test("chave de backup vive sob a chave de software removida no uninstall", () => {
    expect(MARKIIDOWN_BACKUP_KEY.startsWith(`${MARKIIDOWN_SOFTWARE_KEY}\\`)).toBe(true);
  });
});

describe("reg output parsers", () => {
  test("parseRegDefaultValue extrai o valor padrão", () => {
    const output = "HKEY_CURRENT_USER\\Software\\Classes\\.md\r\n    (Default)    REG_SZ    MarkiiDown.Document\r\n";
    expect(parseRegDefaultValue(output)).toBe("MarkiiDown.Document");
    expect(parseRegDefaultValue("HKEY_CURRENT_USER\\Software\\Classes\\X\r\n")).toBeNull();
  });

  test("parseRegDefaultValue reconhece o valor padrão em qualquer idioma do Windows", () => {
    for (const name of ["(Default)", "(padrão)", "(Predeterminado)", "(Standard)", "(par défaut)"]) {
      const output = `\r\nHKEY_CURRENT_USER\\Software\\Classes\\.md\r\n    Foo    REG_SZ    bar\r\n    ${name}    REG_SZ    MarkiiDown.Document\r\n\r\nHKEY_CURRENT_USER\\Software\\Classes\\.md\\ShellNew\r\n`;
      expect(parseRegDefaultValue(output)).toBe("MarkiiDown.Document");
    }
  });

  test("parseRegDefaultValue: valor padrão inexistente não é listado sem /ve, e vazio vira string vazia", () => {
    // Saída real de `reg query` (sem /ve) numa chave sem valor padrão
    expect(parseRegDefaultValue("\r\nHKEY_CURRENT_USER\\Software\\X\r\n    Foo    REG_SZ    bar\r\n\r\n")).toBeNull();
    expect(parseRegDefaultValue("\r\nHKEY_CURRENT_USER\\Software\\X\r\n    (padrão)    REG_SZ    \r\n\r\n")).toBe("");
  });

  test("isUsableBackupValue descarta textos traduzidos de 'valor não definido' e a própria classe", () => {
    expect(isUsableBackupValue("VSCode.md")).toBe(true);
    expect(isUsableBackupValue("(value not set)")).toBe(false);
    expect(isUsableBackupValue("(valor não definido)")).toBe(false);
    expect(isUsableBackupValue(MARKIIDOWN_DOCUMENT_CLASS)).toBe(false);
    expect(isUsableBackupValue("")).toBe(false);
    expect(isUsableBackupValue(null)).toBe(false);
  });

  test("isRegKeyEmpty só considera vazia a chave sem valores e sem subchaves", () => {
    expect(isRegKeyEmpty("")).toBe(true);
    expect(isRegKeyEmpty("\r\nHKEY_CURRENT_USER\\Software\\Classes\\.md\r\n\r\n")).toBe(true);
    expect(isRegKeyEmpty("\r\nHKEY_CURRENT_USER\\Software\\Classes\\.md\r\n    Content Type    REG_SZ    text/markdown\r\n")).toBe(false);
    expect(
      isRegKeyEmpty("\r\nHKEY_CURRENT_USER\\Software\\Classes\\.md\r\n\r\nHKEY_CURRENT_USER\\Software\\Classes\\.md\\OpenWithProgids\r\n")
    ).toBe(false);
  });

  test("parseRegSubkeys ignora linhas de valores", () => {
    const output = "\r\nHKEY_CURRENT_USER\\Software\\Classes\\.md\r\n    (padrão)    REG_SZ    x\r\n\r\nHKEY_CURRENT_USER\\Software\\Classes\\.md\\ShellNew\r\n";
    expect(parseRegSubkeys(output)).toEqual(["HKEY_CURRENT_USER\\Software\\Classes\\.md\\ShellNew"]);
  });

  test("parseRegNamedValue extrai valor nomeado com regex escapado", () => {
    const output =
      "HKEY_CURRENT_USER\\Software\\MarkiiDown\\Backup\r\n    .md    REG_SZ    VSCode.md\r\n";
    expect(parseRegNamedValue(output, ".md")).toBe("VSCode.md");
    expect(parseRegNamedValue(output, ".markdown")).toBeNull();
  });

  test("parseRegSubkeys pula a primeira linha (a própria chave)", () => {
    const output = [
      "HKEY_CURRENT_USER\\Software\\Classes\\Applications",
      "HKEY_CURRENT_USER\\Software\\Classes\\Applications\\markiidown.exe",
      "HKEY_CURRENT_USER\\Software\\Classes\\Applications\\outro.exe",
      "",
    ].join("\r\n");
    expect(parseRegSubkeys(output)).toEqual([
      "HKEY_CURRENT_USER\\Software\\Classes\\Applications\\markiidown.exe",
      "HKEY_CURRENT_USER\\Software\\Classes\\Applications\\outro.exe",
    ]);
    expect(parseRegSubkeys("HKEY_CURRENT_USER\\Software\\Classes\\Applications\r\n")).toEqual([]);
  });
});

describe("parseApplicationKeysFromSearch", () => {
  test("acha as chaves de aplicativo cujo comando de abrir aponta para o MarkiiDown", () => {
    const output = [
      "",
      "HKEY_CURRENT_USER\\Software\\Classes\\Applications\\markiidown.exe\\shell\\open\\command",
      '    (padrão)    REG_SZ    "C:\\Apps\\markiidown.exe" "%1"',
      "",
      "HKEY_CURRENT_USER\\Software\\Classes\\Applications\\markiidown.exe\\shell\\edit\\command",
      '    (padrão)    REG_SZ    "C:\\Apps\\markiidown.exe" "%1" --edit',
      "",
      "HKEY_CURRENT_USER\\Software\\Classes\\Applications\\md-renomeado.exe\\shell\\open\\command",
      '    (Default)    REG_SZ    "D:\\x\\md-renomeado.exe" "%1"',
      "",
      "Fim da pesquisa: 3 correspondência(s) encontrada(s).",
    ].join("\r\n");
    expect(parseApplicationKeysFromSearch(output)).toEqual([
      "HKEY_CURRENT_USER\\Software\\Classes\\Applications\\markiidown.exe",
      "HKEY_CURRENT_USER\\Software\\Classes\\Applications\\md-renomeado.exe",
    ]);
    expect(parseApplicationKeysFromSearch("Fim da pesquisa: 0 correspondência(s) encontrada(s).")).toEqual([]);
  });
});

describe("buildUninstallEntryCommands", () => {
  test("registra Publisher 1155dosilicon e UninstallString apontando para --uninstall", () => {
    const cmds = buildUninstallEntryCommands({
      exePath: EXE,
      installDir: "C:\\Users\\Teste\\AppData\\Local\\MarkiiDown",
      iconValue: ICON,
      version: "2.0.0",
    });
    const valueOf = (name: string) => {
      const cmd = cmds.find((c) => c[2] === MARKIIDOWN_UNINSTALL_KEY && c[4] === name);
      return cmd ? cmd[cmd.indexOf("/d") + 1] : undefined;
    };
    expect(valueOf("DisplayName")).toBe("MarkiiDown");
    expect(valueOf("Publisher")).toBe(MARKIIDOWN_PUBLISHER);
    expect(valueOf("DisplayVersion")).toBe("2.0.0");
    expect(valueOf("UninstallString")).toBe(`"${EXE}" --uninstall`);
  });
});

describe("formatIconValue", () => {
  test("quota caminho .ico e forma exe,0", () => {
    expect(formatIconValue("C:\\App com Espaço\\markiidown.ico")).toBe('"C:\\App com Espaço\\markiidown.ico"');
    expect(formatIconValue("C:\\App com Espaço\\markiidown.exe,0")).toBe(
      '"C:\\App com Espaço\\markiidown.exe",0'
    );
    expect(formatIconValue('"C:\\App\\a.ico"')).toBe('"C:\\App\\a.ico"');
  });
});
