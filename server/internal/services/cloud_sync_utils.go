package services

func maxUint(values ...uint) uint {
	var max uint
	for _, v := range values {
		if v > max {
			max = v
		}
	}
	if max == 0 {
		return 1
	}
	return max
}
