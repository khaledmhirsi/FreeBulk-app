import DateTimePicker, { type DateTimePickerChangeEvent } from '@react-native-community/datetimepicker'
import { StyleSheet, View } from 'react-native'
import { useTheme } from '../../theme/ThemeProvider'

export interface BirthDatePickerProps {
  date: Date
  onDateChange: (date: Date) => void
  minDate: Date
  maxDate: Date
}

/** iOS: the system date wheels (UIDatePicker), in the system label colour. */
export function BirthDatePicker({ date, onDateChange, minDate, maxDate }: BirthDatePickerProps) {
  const theme = useTheme()

  const onValueChange = (_event: DateTimePickerChangeEvent, selectedDate: Date) => {
    onDateChange(selectedDate)
  }

  return (
    <View style={styles.container}>
      <DateTimePicker
        value={date}
        mode="date"
        display="spinner"
        onValueChange={onValueChange}
        minimumDate={minDate}
        maximumDate={maxDate}
        themeVariant={theme.isDark ? 'dark' : 'light'}
        style={styles.picker}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  picker: {
    height: 216,
    width: '100%',
  },
})
