using System;
using System.Runtime.InteropServices;

class IconRefresh {
    [DllImport("shell32.dll")]
    static extern void SHChangeNotify(int wEventId, int uFlags, string dwItem1, string dwItem2);
    
    static void Main() {
        // SHCNE_ASSOCCHANGED = 0x08000000
        // SHCNF_IDLIST = 0x0000
        SHChangeNotify(0x08000000, 0x0000, null, null);
        Console.WriteLine("Icon cache refreshed");
    }
}
