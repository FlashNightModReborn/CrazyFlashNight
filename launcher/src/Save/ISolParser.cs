// 旧存档导入只读入口。生产环境使用 NativeSolParser，测试可注入受控样本。

namespace CF7Launcher.Save
{
    public interface ISolParser
    {
        /// <summary>
        /// 解析一个 .sol 文件，返回 <see cref="SolParseResult"/>。
        /// 该方法不得抛异常：所有错误经 result.ReturnCode + result.Error 回传。
        /// </summary>
        SolParseResult Parse(string path);
    }
}
