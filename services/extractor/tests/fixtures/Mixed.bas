Attribute VB_Name = "Mixed"
Option Explicit

#If VBA7 Then
Private Declare PtrSafe Function GetTickCount Lib "kernel32" () As Long
#End If

' Pure helper: portable. The word Kill in this comment must not flag it.
Public Function Commission(ByVal sales As Double, Optional rate As Double = 0.05) As Double
    Dim note As String
    note = "Kill the deal? Shell out?"
    Commission = Round(sales * rate, 2)
End Function

Function Bonus(sales#, months%, _
               ByRef tier As String) As Currency
    Bonus = CCur(Commission(sales) * months)
End Function

Sub ExportReport()
    Open "C:\out.txt" For Output As #1
    Print #1, Bonus(100, 2, "A")
    Close #1
End Sub

Sub RunAll()
    ExportReport
End Sub

Sub Fetch()
    Dim http As Object
    Set http = CreateObject("MSXML2.XMLHTTP")
End Sub

Sub Timer()
    Debug.Print GetTickCount()
End Sub

Private Sub Workbook_Open()
    UserForm1.Show
End Sub

Sub Ask()
    Dim x
    x = InputBox("Value?")
End Sub

Sub Launch()
    Call Shell("notepad.exe", vbNormalFocus)
End Sub

Sub Untyped(a, b)
End Sub
