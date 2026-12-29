import catalogue from './options.generated.json' with { type: 'json' };
export const NUITKA_REFERENCE = '随附 --help';
export const OPTION_GROUPS = {output:'输入与输出',imports:'依赖模块',data:'资源与元数据',onefile:'单文件',compiler:'编译器与优化',runtime:'运行与环境',windows:'Windows',macos:'macOS',linux:'Linux',version:'版本信息',installer:'安装包',plugins:'Nuitka 插件',reports:'报告与日志',container:'容器',debug:'开发与调试'} as const;
export type OptionGroup = keyof typeof OPTION_GROUPS;
export type OptionDefinition = {key:string;label:string;group:OptionGroup;kind:'flag'|'text'|'choice'|'list'|'mapping'|'repeat-choice';hint:string;choices?:readonly string[];path?:'file'|'directory';output?:boolean};
export const OPTIONS = catalogue.options as readonly OptionDefinition[];
export const OPTION_BY_KEY: Record<string,OptionDefinition> = Object.fromEntries(OPTIONS.map(option=>[option.key,option]));
export const OPTION_BY_ALIAS: Record<string,OptionDefinition> = Object.fromEntries(OPTIONS.map(option=>['--'+option.key,option]));
export const REFERENCE_SHA256 = catalogue.sha256;
