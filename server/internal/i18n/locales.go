package i18n

// DefaultLocales returns baseline translations for the initial API responses.
func DefaultLocales() map[string]map[string]string {
	return map[string]map[string]string{
		"en": {
			"status.ok":                      "Success",
			"error.internal":                 "Something went wrong. Please try again later.",
			"error.unauthorized":             "Authentication required.",
			"error.tenant.missing":           "Tenant identifier is required.",
			"error.tenant.invalid":           "Tenant could not be resolved.",
			"error.contact.invalid":          "Invalid contact identifier.",
			"error.contact.notFound":         "Contact not found.",
			"error.knowledge.invalidInput":   "Knowledge entry requires a title and answer.",
			"error.knowledge.missingId":      "Knowledge entry identifier is required.",
			"error.messages.invalidInput":    "Message template requires a template and content.",
			"error.messages.missingId":       "Message template identifier is required.",
			"error.todos.invalidInput":       "Todo item requires a title or has invalid fields.",
			"error.todos.missingId":          "Todo identifier is required.",
			"error.validation":               "Validation failed. Please check your input.",
			"error.validation.failed":        "Validation failed. Please check your input.",
			"error.validation.required":      "This field is required.",
			"error.notFound":                 "Resource not found.",
			"error.message.listFailed":       "Failed to list messages.",
			"error.login.invalidCredentials": "Invalid username, password, or tenant code.",
		},
		"zh": {
			"status.ok":                      "操作成功",
			"error.internal":                 "服务器出现错误，请稍后再试。",
			"error.unauthorized":             "需要登录验证。",
			"error.tenant.missing":           "缺少租户标识。",
			"error.tenant.invalid":           "无法识别租户。",
			"error.contact.invalid":          "联系人标识无效。",
			"error.contact.notFound":         "未找到联系人。",
			"error.knowledge.invalidInput":   "知识条目需要填写标题和内容。",
			"error.knowledge.missingId":      "缺少知识条目的标识。",
			"error.messages.invalidInput":    "模版消息需要填写模版和内容。",
			"error.messages.missingId":       "缺少模版消息的标识。",
			"error.todos.invalidInput":       "待办事项需要标题或包含无效字段。",
			"error.todos.missingId":          "缺少待办事项的标识。",
			"error.validation":               "验证失败，请检查您的输入。",
			"error.validation.failed":        "验证失败，请检查您的输入。",
			"error.validation.required":      "此字段为必填项。",
			"error.notFound":                 "未找到资源。",
			"error.message.listFailed":       "获取消息列表失败。",
			"error.login.invalidCredentials": "用户名、密码或租户代码不正确。",
		},
	}
}
