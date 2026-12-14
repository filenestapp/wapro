#!/usr/bin/env python3
"""
自动拆分 translations.js 文件到多个模块
"""

import re
import os
from pathlib import Path

def read_file(filepath):
    """读取文件内容"""
    with open(filepath, 'r', encoding='utf-8') as f:
        return f.read()

def extract_sections(content, lang):
    """提取指定语言的所有section"""
    # 匹配语言块 - 改进的正则表达式
    # 寻找 "lang: {" 开始，到 "},\n" 或 "}\n};" 结束
    if lang == 'en':
        # 英文块: en: { ... },  (可能有多个空白行)
        lang_pattern = r'en:\s*\{(.*?)\}\s*,\s*zh:'
    else:
        # 中文块: zh: { ... }
        lang_pattern = r'zh:\s*\{(.*?)\}\s*\};'

    lang_match = re.search(lang_pattern, content, re.DOTALL)

    if not lang_match:
        print(f'   Warning: Could not extract {lang} section')
        return {}

    lang_content = lang_match.group(1)

    # 提取所有注释section
    sections = {}
    current_section = None
    current_content = []

    lines = lang_content.split('\n')

    for line in lines:
        # 检查是否是section注释
        comment_match = re.match(r'^\s*//\s*(.+)$', line)
        if comment_match:
            # 保存之前的section
            if current_section:
                sections[current_section] = '\n'.join(current_content)
            # 开始新section
            current_section = comment_match.group(1).strip()
            current_content = []
        elif current_section and line.strip():
            current_content.append(line)

    # 保存最后一个section
    if current_section:
        sections[current_section] = '\n'.join(current_content)

    return sections

def section_to_module_name(section_name):
    """将section名称转换为模块文件名"""
    # 映射规则
    mappings = {
        'Navigation': 'navigation',
        'Common': 'common',
        'Calendar': 'calendar',
        'Dashboard': 'dashboard',
        'Dashboard specific': 'dashboard',
        'Contacts': 'contacts',
        'Contact related': 'contacts',
        'Contact Sync': 'contacts',
        'Bulk Message': 'bulkMessage',
        'BulkMessage specific': 'bulkMessage',
        'BulkMessage additional strings': 'bulkMessage',
        'CSV Upload': 'csv',
        'Message Templates': 'messageTemplates',
        'Settings': 'settings',
        'Settings specific': 'settings',
        'Messages': 'messages',
        'Errors': 'errors',
        'Batch Operations': 'batchOperations',
        'WhatsApp specific': 'whatsapp',
        'Placeholders': 'placeholders',
        'Todo List': 'todos',
        'Smart Reply and Translation': 'smartReply',
        'Knowledge Base': 'knowledge',
        'Time-based Auto Reply': 'timeBasedReply',
        'Translation Management': 'translationManagement',
        'Translation Widget': 'translationWidget',
        'Phone Input Features': 'phoneInput',
        'Pause/Resume functionality': 'pauseResume',
        'Language Selector': 'languageSelector',
        'Chat Button Settings': 'chatButton',
        'Sync System': 'sync',
        'Sync Settings': 'sync',
        'Additional sync UI text': 'sync',
        'Sync Errors': 'sync',
        'Sync Time Management': 'sync',
        'Cloud Sync Toggle': 'sync',
        'Incremental Sync': 'sync',
        'Progress Templates': 'sync',
        'Tenant Management': 'tenant',
        'Workflows': 'workflows',
        'Credentials': 'credentials',
        'Birthday': 'birthday',
        'Calendar Module': 'calendarModule',
        'Year Progress': 'yearProgress',
        'Destiny': 'destiny',
    }

    return mappings.get(section_name, section_name.lower().replace(' ', '_').replace('-', '_'))

def write_module_file(base_dir, lang, module_name, content):
    """写入模块文件"""
    module_dir = Path(base_dir) / 'locales' / lang
    module_dir.mkdir(parents=True, exist_ok=True)

    filepath = module_dir / f'{module_name}.js'

    with open(filepath, 'w', encoding='utf-8') as f:
        f.write('export default {\n')
        f.write(content)
        f.write('\n};\n')

    print(f'✓ Created {lang}/{module_name}.js')

def merge_sections_by_module(sections):
    """将sections按模块名合并"""
    modules = {}

    for section_name, content in sections.items():
        module_name = section_to_module_name(section_name)

        if module_name not in modules:
            modules[module_name] = []

        modules[module_name].append(f'  // {section_name}\n{content}')

    # 合并每个模块的内容
    merged = {}
    for module_name, contents in modules.items():
        merged[module_name] = '\n\n'.join(contents)

    return merged

def create_index_file(base_dir, lang, module_names):
    """创建索引文件"""
    index_dir = Path(base_dir) / 'locales' / lang
    index_dir.mkdir(parents=True, exist_ok=True)

    filepath = index_dir / 'index.js'

    # 生成imports
    imports = '\n'.join([f"import {name} from './{name}.js';" for name in sorted(module_names)])

    # 生成export
    exports = ',\n  '.join([f'...{name}' for name in sorted(module_names)])

    content = f"""{imports}

export default {{
  {exports}
}};
"""

    with open(filepath, 'w', encoding='utf-8') as f:
        f.write(content)

    print(f'✓ Created {lang}/index.js')

def create_main_file(base_dir):
    """创建新的主文件"""
    filepath = Path(base_dir) / 'translations.new.js'

    content = """import en from './locales/en/index.js';
import zh from './locales/zh/index.js';

export const translations = {
  en,
  zh
};
"""

    with open(filepath, 'w', encoding='utf-8') as f:
        f.write(content)

    print('✓ Created translations.new.js')

def main():
    base_dir = Path(__file__).parent
    original_file = base_dir / 'translations.js'

    print('🚀 Starting translation file split...\n')

    # 读取原文件
    content = read_file(original_file)

    # 提取英文和中文sections
    print('📖 Extracting sections...')
    en_sections = extract_sections(content, 'en')
    zh_sections = extract_sections(content, 'zh')

    print(f'   Found {len(en_sections)} English sections')
    print(f'   Found {len(zh_sections)} Chinese sections\n')

    # 按模块合并sections
    print('🔄 Merging sections by module...')
    en_modules = merge_sections_by_module(en_sections)
    zh_modules = merge_sections_by_module(zh_sections)

    # 获取所有模块名
    all_modules = set(list(en_modules.keys()) + list(zh_modules.keys()))
    print(f'   Created {len(all_modules)} modules\n')

    # 写入模块文件
    print('📝 Writing module files...')
    for module_name in sorted(all_modules):
        if module_name in en_modules:
            write_module_file(base_dir, 'en', module_name, en_modules[module_name])
        if module_name in zh_modules:
            write_module_file(base_dir, 'zh', module_name, zh_modules[module_name])

    print()

    # 创建索引文件
    print('📋 Creating index files...')
    create_index_file(base_dir, 'en', all_modules)
    create_index_file(base_dir, 'zh', all_modules)

    print()

    # 创建新的主文件
    print('📄 Creating main translations file...')
    create_main_file(base_dir)

    print('\n✅ Translation file split complete!\n')
    print('📁 File structure:')
    print('   locales/')
    print('   ├── en/')
    print(f'   │   ├── index.js')
    for module_name in sorted(all_modules):
        print(f'   │   └── {module_name}.js')
    print('   └── zh/')
    print(f'       ├── index.js')
    for module_name in sorted(all_modules):
        print(f'       └── {module_name}.js')
    print()
    print('🔄 Next steps:')
    print('   1. Review the generated files')
    print('   2. Backup your original translations.js')
    print('   3. Replace translations.js with translations.new.js')
    print('   4. Test the application')

if __name__ == '__main__':
    main()
