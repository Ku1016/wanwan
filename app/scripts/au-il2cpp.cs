// FR-32：離線檢查模組 DLL 裡要註冊進 IL2CPP 的類別。只讀中繼資料，不載入、不執行模組。由 check-au-il2cpp.js 編譯執行。
// 規則照遊戲裡那版 Il2CppInterop.Runtime（1.5.3）的 ClassInjector：[RegisterInIl2Cpp] 類別自己宣告的
// 方法、所屬屬性、所屬事件都沒標 [HideFromIl2Cpp] 的，回傳和每個參數都
// 它把所有值型別（含 ref）都算支援，轉的時候卻要拿 IL2CPP 的類別指標：模組自己或 .NET 的受控結構沒有指標，整個類別註冊失敗
// （v2.858～v2.865 的面板就是這樣：OnGUI 的區域函式同時抓 this 和區域變數，被編成帶 ref 閉包結構的
// 這只是已知風險的一道離線檢查；畫不畫得出來要進遊戲看 BepInEx 的 LogOutput.log。
using System;
using System.Collections.Generic;
using System.Collections.Immutable;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;

// 一個簽章裡的型別對註冊器來說是哪一種：支援｜不支援（整個方法會被略過）｜受控結構（註冊會失敗）｜判斷不了
enum Kind { Ok, Skipped, Struct, Unknown }

readonly record struct Sig(string Name, Kind Kind);

sealed class Types : ISignatureTypeProvider<Sig, object>
{
    // 這個組件的型別是不是 IL2CPP 那邊的（遊戲和 Unity 轉出來的）；受控的函式庫回 false；不認得回 null
    public static bool? Interop(string asm) =>
        asm.StartsWith("UnityEngine") || asm.StartsWith("Unity.") || asm.StartsWith("Assembly-CSharp") || (asm.StartsWith("Il2Cpp") && !asm.StartsWith("Il2CppInterop")) ? true
        : asm.StartsWith("System") || asm is "mscorlib" or "netstandard" or "Reactor" or "0Harmony" or "Google.Protobuf" || asm.StartsWith("Microsoft.") || asm.StartsWith("BepInEx") || asm.StartsWith("Il2CppInterop") ? false
        : null;

    public Sig GetPrimitiveType(PrimitiveTypeCode code) => new(code.ToString(), code switch
    {
        PrimitiveTypeCode.Object => Kind.Skipped, // System.Object 不是 IL2CPP 的物件
        PrimitiveTypeCode.TypedReference => Kind.Unknown,
        _ => Kind.Ok,
    });

    public Sig GetTypeFromDefinition(MetadataReader r, TypeDefinitionHandle handle, byte raw) =>
        new(Program.Name(r, handle), raw == 0x11 ? Kind.Struct : raw == 0x12 ? Program.ClassKind(r, handle) : Kind.Unknown);

    public Sig GetTypeFromReference(MetadataReader r, TypeReferenceHandle handle, byte raw)
    {
        TypeReference t = r.GetTypeReference(handle);
        string name = (r.GetString(t.Namespace) is { Length: > 0 } ns ? ns + "." : "") + r.GetString(t.Name);
        EntityHandle scope = t.ResolutionScope;
        while (scope.Kind == HandleKind.TypeReference) // 巢狀型別：往外找到所在的組件
        {
            TypeReference outer = r.GetTypeReference((TypeReferenceHandle)scope);
            name = r.GetString(outer.Name) + "+" + name;
            scope = outer.ResolutionScope;
        }
        if (scope.Kind != HandleKind.AssemblyReference || raw is not (0x11 or 0x12)) return new(name, Kind.Unknown);
        string asm = r.GetString(r.GetAssemblyReference((AssemblyReferenceHandle)scope).Name);
        return new($"[{asm}]{name}", Interop(asm) switch
        {
            true => Kind.Ok,
            null => Kind.Unknown,
            _ => raw == 0x11 ? Kind.Struct : asm == "Il2CppInterop.Runtime" ? Kind.Ok : Kind.Skipped, // Il2CppInterop.Runtime 的類別是 IL2CPP 陣列、物件的包裝
        });
    }

    public Sig GetTypeFromSpecification(MetadataReader r, object context, TypeSpecificationHandle handle, byte raw) => r.GetTypeSpecification(handle).DecodeSignature(this, context);
    public Sig GetGenericInstantiation(Sig generic, ImmutableArray<Sig> args) => new($"{generic.Name}<{string.Join(", ", args.Select(a => a.Name))}>", generic.Kind);
    public Sig GetByReferenceType(Sig element) => new("ref " + element.Name, element.Kind);
    public Sig GetSZArrayType(Sig element) => new(element.Name + "[]", Kind.Skipped); // 受控陣列不是 IL2CPP 的物件
    public Sig GetArrayType(Sig element, ArrayShape shape) => new(element.Name + "[" + new string(',', shape.Rank - 1) + "]", Kind.Skipped);
    public Sig GetPointerType(Sig element) => new(element.Name + "*", Kind.Skipped);
    public Sig GetFunctionPointerType(MethodSignature<Sig> signature) => new("函式指標", Kind.Unknown);
    public Sig GetGenericMethodParameter(object context, int index) => new("!!" + index, Kind.Unknown);
    public Sig GetGenericTypeParameter(object context, int index) => new("!" + index, Kind.Unknown);
    public Sig GetModifiedType(Sig modifier, Sig unmodified, bool required) => unmodified;
    public Sig GetPinnedType(Sig element) => element;
}

static class Program
{
    // 型別的全名（巢狀的用 + 接）
    public static string Name(MetadataReader r, TypeDefinitionHandle handle)
    {
        TypeDefinition t = r.GetTypeDefinition(handle);
        TypeDefinitionHandle outer = t.GetDeclaringType();
        string ns = r.GetString(t.Namespace);
        return (outer.IsNil ? (ns == "" ? "" : ns + ".") : Name(r, outer) + "+") + r.GetString(t.Name);
    }

    // 模組自己的類別是不是繼承自 IL2CPP 的物件（MonoBehaviour 之類）：是→支援；繼承受控類別→不支援；基底是泛型
    public static Kind ClassKind(MetadataReader r, TypeDefinitionHandle handle)
    {
        for (int depth = 0; depth < 32; depth++)
        {
            EntityHandle b = r.GetTypeDefinition(handle).BaseType;
            if (b.IsNil) return Kind.Skipped; // 介面
            if (b.Kind == HandleKind.TypeDefinition) { handle = (TypeDefinitionHandle)b; continue; }
            if (b.Kind != HandleKind.TypeReference) return Kind.Unknown;
            EntityHandle scope = r.GetTypeReference((TypeReferenceHandle)b).ResolutionScope;
            if (scope.Kind != HandleKind.AssemblyReference) return Kind.Unknown;
            return Types.Interop(r.GetString(r.GetAssemblyReference((AssemblyReferenceHandle)scope).Name)) switch { true => Kind.Ok, false => Kind.Skipped, _ => Kind.Unknown };
        }
        return Kind.Unknown;
    }

    // 一個自訂屬性的類別名
    static string Attr(MetadataReader r, CustomAttributeHandle handle)
    {
        EntityHandle ctor = r.GetCustomAttribute(handle).Constructor;
        if (ctor.Kind == HandleKind.MemberReference)
        {
            EntityHandle parent = r.GetMemberReference((MemberReferenceHandle)ctor).Parent;
            return parent.Kind == HandleKind.TypeReference ? r.GetString(r.GetTypeReference((TypeReferenceHandle)parent).Name)
                : parent.Kind == HandleKind.TypeDefinition ? r.GetString(r.GetTypeDefinition((TypeDefinitionHandle)parent).Name) : "?";
        }
        return ctor.Kind == HandleKind.MethodDefinition ? r.GetString(r.GetTypeDefinition(r.GetMethodDefinition((MethodDefinitionHandle)ctor).GetDeclaringType()).Name) : "?";
    }

    static bool Has(MetadataReader r, CustomAttributeHandleCollection attrs, string name) => attrs.Any(a => Attr(r, a).StartsWith(name));

    // 檢查一個 DLL；回傳 (註冊類別數, 會讓註冊失敗的, 註冊器會略過的, 判斷不了的)
    static (int types, List<string> fail, List<string> skip, List<string> unknown) Check(string path)
    {
        using FileStream stream = File.OpenRead(path);
        using PEReader pe = new(stream);
        MetadataReader r = pe.GetMetadataReader();
        Types provider = new();
        List<string> fail = new(), skip = new(), unknown = new();
        int types = 0;
        foreach (TypeDefinitionHandle th in r.TypeDefinitions)
        {
            TypeDefinition t = r.GetTypeDefinition(th);
            if (!Has(r, t.GetCustomAttributes(), "RegisterInIl2Cpp")) continue;
            types++;
            // 標在屬性或事件上的 [HideFromIl2Cpp] 也算數
            HashSet<MethodDefinitionHandle> hidden = new();
            foreach (PropertyDefinitionHandle ph in t.GetProperties())
            {
                PropertyDefinition p = r.GetPropertyDefinition(ph);
                if (!Has(r, p.GetCustomAttributes(), "HideFromIl2Cpp")) continue;
                PropertyAccessors a = p.GetAccessors();
                hidden.Add(a.Getter); hidden.Add(a.Setter);
                foreach (MethodDefinitionHandle other in a.Others) hidden.Add(other);
            }
            foreach (EventDefinitionHandle eh in t.GetEvents())
            {
                EventDefinition e = r.GetEventDefinition(eh);
                if (!Has(r, e.GetCustomAttributes(), "HideFromIl2Cpp")) continue;
                EventAccessors a = e.GetAccessors();
                hidden.Add(a.Adder); hidden.Add(a.Remover);
            }
            foreach (MethodDefinitionHandle mh in t.GetMethods())
            {
                MethodDefinition m = r.GetMethodDefinition(mh);
                string name = r.GetString(m.Name);
                if ((m.Attributes & MethodAttributes.Static) != 0 || name is ".ctor" or "Finalize") continue;
                if (hidden.Contains(mh) || Has(r, m.GetCustomAttributes(), "HideFromIl2Cpp")) continue;
                MethodSignature<Sig> sig = m.DecodeSignature(provider, null);
                List<Sig> all = sig.ParameterTypes.Append(sig.ReturnType).ToList();
                string text = $"{Name(r, th)}::{name}({string.Join(", ", sig.ParameterTypes.Select(p => p.Name))}) -> {sig.ReturnType.Name}";
                // 有一個型別不支援，註冊器就略過整個方法（不會去轉，也就不會壞）；都支援才會去轉，這時受控結構會讓整個類別註冊失敗。
                // 泛型方法本身不另外擋：註冊器沒有特別排除，MovementSuggestion 的三個泛型方法在遊戲裡一直註冊得過。
                if (all.Any(s => s.Kind == Kind.Skipped)) skip.Add(text);
                else if (all.Any(s => s.Kind == Kind.Unknown)) unknown.Add(text);
                else if (all.Any(s => s.Kind == Kind.Struct)) fail.Add(text);
            }
        }
        return (types, fail, skip, unknown);
    }

    // 用法：<dll>…；或 --expect <方法名片段> <dll>（已知壞掉的樣本：要剛好抓到那一個才算過）。回傳結束碼
    static int Main(string[] args)
    {
        string expect = args.Length > 1 && args[0] == "--expect" ? args[1] : null;
        string[] dlls = expect == null ? args : args.Skip(2).ToArray();
        if (dlls.Length == 0) { Console.Error.WriteLine("要給 Neuro.dll 的路徑"); return 2; }
        int bad = 0;
        foreach (string dll in dlls)
        {
            (int types, List<string> fail, List<string> skip, List<string> unknown) = Check(dll);
            Console.WriteLine($"# {dll}\n要註冊的類別 {types} 個");
            void List(string title, List<string> items) { Console.WriteLine($"{title} {items.Count} 個"); foreach (string s in items) Console.WriteLine("  " + s); }
            List("會讓整個類別註冊失敗（簽章帶受控結構）", fail);
            List("判斷不了（要人看，或加 [HideFromIl2Cpp]）", unknown);
            List("註冊器會略過、記一行警告（簽章有受控的參考型別）", skip);
            bool ok = expect == null
                ? types > 0 && fail.Count == 0 && unknown.Count == 0
                : fail.Count == 1 && fail[0].Contains(expect) && unknown.Count == 0;
            Console.WriteLine(types == 0 ? "沒找到要註冊的類別：這不是模組的 DLL，或讀錯了。"
                : expect != null ? (ok ? $"已知的壞例有被抓到：{expect}" : $"已知的壞例沒有照預期被抓到（要剛好一個、名字含 {expect}）。")
                : ok ? "通過：沒有會讓註冊失敗的方法。" : "不通過。");
            if (!ok) bad++;
        }
        return bad == 0 ? 0 : 1;
    }
}
