package uz.yaya2.sound

import androidx.core.content.FileProvider

// its own class, so it never clashes with another library's FileProvider entry
class YayaSoundProvider : FileProvider()
