import java.math.BigDecimal;
import java.text.DecimalFormat;
import java.text.MessageFormat;
import java.util.*;
import java.util.stream.*;

/** 書式は、java.base以外のモジュール（jdk.localedata）の地域ごとの情報も探す */
public class Formats {
    public static void main(String[] args) {
        System.out.println(String.format("%d %s %5.2f|%-5s|%05d|%x|%c|%b|%,d|%e", 1, "漢字", 3.14159, "左", 42, 255, 'あ', true, 1234567, 12345.678));
        System.out.printf("%08.3f %+d %(d %o%n", -3.5, 7, -8, 8);
        System.out.println("%s は %s".formatted("これ", List.of(1, 2)));
        System.out.println(String.format(Locale.GERMANY, "%,.2f", 1234567.891));
        System.out.println(String.format(Locale.JAPAN, "%,d", 1234567));
        System.out.println(IntStream.of(3, 1, 2).summaryStatistics());
        System.out.println(Stream.of("a", "bb").collect(Collectors.summarizingDouble(String::length)));
        System.out.println(new DecimalFormat("#,##0.00").format(new BigDecimal("1234.5")));
        System.out.println(MessageFormat.format("{0}が{1}個", "りんご", 3));
        try {
            String.format("%d", "文字");
        } catch (IllegalFormatException e) {
            System.out.println(e);
        }
    }
}
